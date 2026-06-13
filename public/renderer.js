// ==================== Canvas 渲染引擎 ====================

const Renderer = {
  canvas: null,
  ctx: null,
  minimapCanvas: null,
  minimapCtx: null,
  cameraX: 150, cameraY: 150,
  targetCamX: 150, targetCamY: 150,
  map: null,
  players: [],
  localPlayerId: null,
  effects: [],           // [{ cells:Set, color, alpha, decay }]
  mapImageData: null,    // 预渲染的地图
  mapCanvas: null,
  minimapBg: null,       // 预渲染的小地图地形
  _dpr: 1,               // devicePixelRatio
  _canvasW: 0, _canvasH: 0,

  COLORS: {
    0: '#3d4a2e', // 平地 - 深橄榄绿
    1: '#4a4550', // 障碍 - 石灰色
    2: '#2a4a6a', // 水 - 深蓝
    3: '#1a0a08', // 深坑 - 暗红黑
  },

  PLAYER_COLORS: [
    '#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c',
  ],

  init(canvasId, minimapId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas.getContext('2d');
    this.minimapCanvas = document.getElementById(minimapId);
    this.minimapCtx = this.minimapCanvas.getContext('2d');
    this._dpr = Math.min(window.devicePixelRatio || 1, 2); // Cap 2x for perf
    this.resizeCanvas();
    window.addEventListener('resize', () => this.resizeCanvas());
  },

  resizeCanvas() {
    const dpr = this._dpr;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this._canvasW = w;
    this._canvasH = h;
  },

  setMap(mapData, mapSeed) {
    this.map = mapData;
    // 生成细节噪声用于颜色变化（种子偏移避免与地形生成相同）
    const detailRng = mulberry32((mapSeed || 42) + 99999);
    const detailNoise = new Perlin2D(detailRng);

    // 预渲染地图到离屏canvas
    this.mapCanvas = document.createElement('canvas');
    this.mapCanvas.width = 300;
    this.mapCanvas.height = 300;
    const mctx = this.mapCanvas.getContext('2d');
    const imgData = mctx.createImageData(300, 300);

    for (let y = 0; y < 300; y++) {
      for (let x = 0; x < 300; x++) {
        const i = y * 300 + x;
        const tile = mapData[i];
        // 细节噪声 [-1, 1] 用于颜色微调
        const d = detailNoise.noise(x / 5, y / 5) * 2 - 1;
        const d2 = detailNoise.noise(x / 3 + 50, y / 3 + 50) * 2 - 1;

        let r, g, b;
        if (tile === 1) {
          // 山：灰褐色系，带纹理
          const v = 70 + d * 15 + d2 * 8;
          r = v; g = v - 5 + d2 * 3; b = v - 12 + d * 5;
        } else if (tile === 2) {
          // 水：蓝系，深浅变化模拟深度
          r = 30 + d * 8;
          g = 65 + d * 10 + d2 * 6;
          b = 95 + d * 15 + d2 * 10;
        } else {
          // 平地：绿/棕色系，自然斑驳
          r = 58 + d * 8 + d2 * 4;
          g = 72 + d * 12 + d2 * 6;
          b = 38 + d * 6 + d2 * 3;
        }

        const idx = i * 4;
        imgData.data[idx] = Math.max(0, Math.min(255, r));
        imgData.data[idx + 1] = Math.max(0, Math.min(255, g));
        imgData.data[idx + 2] = Math.max(0, Math.min(255, b));
        imgData.data[idx + 3] = 255;
      }
    }
    mctx.putImageData(imgData, 0, 0);

    // 预渲染小地图地形到离屏 canvas（避免每帧 14400 次 map 查找）
    this._renderMinimapBg();
  },

  _renderMinimapBg() {
    const mw = 120, mh = 120;
    this.minimapBg = document.createElement('canvas');
    this.minimapBg.width = mw;
    this.minimapBg.height = mh;
    const bctx = this.minimapBg.getContext('2d');
    bctx.fillStyle = 'rgba(0,0,0,0.5)';
    bctx.fillRect(0, 0, mw, mh);

    if (!this.map) return;

    const ratio = 300 / mw;
    for (let my = 0; my < mh; my++) {
      for (let mx = 0; mx < mw; mx++) {
        const tile = this.map[Math.floor(my * ratio) * 300 + Math.floor(mx * ratio)];
        if (tile === 1) bctx.fillStyle = '#4a4550';
        else if (tile === 2) bctx.fillStyle = '#2a4a6a';
        else bctx.fillStyle = '#3d4a2e';
        bctx.fillRect(mx, my, 1, 1);
      }
    }
  },

  updateCamera(localPlayer) {
    if (localPlayer) {
      this.targetCamX = localPlayer.x;
      this.targetCamY = localPlayer.y;
    }
    // 平滑镜头
    this.cameraX += (this.targetCamX - this.cameraX) * 0.15;
    this.cameraY += (this.targetCamY - this.cameraY) * 0.15;
  },

  setPlayers(players, localId) {
    this.players = players;
    this.localPlayerId = localId;
  },

  addEffect(cells, color, duration) {
    this.effects.push({
      cells,
      color,
      alpha: 1,
      decay: 1 / (duration / 16), // 约60fps
    });
    // 防止特效堆积（保留最新的100个）
    if (this.effects.length > 100) {
      this.effects.splice(0, this.effects.length - 100);
    }
  },

  render() {
    const ctx = this.ctx;
    const dpr = this._dpr;
    // HiDPI：重置变换矩阵并应用缩放，后续所有坐标使用逻辑像素
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cw = this._canvasW;
    const ch = this._canvasH;
    const scale = 8; // 每个格子8像素

    // 清除
    ctx.fillStyle = '#0a0a1a';
    ctx.fillRect(0, 0, cw, ch);

    if (!this.map) return;

    // 地图偏移
    const ox = cw / 2 - this.cameraX * scale;
    const oy = ch / 2 - this.cameraY * scale;

    // 绘制地图（从预渲染canvas缩放绘制）
    const viewW = Math.ceil(cw / scale) + 2;
    const viewH = Math.ceil(ch / scale) + 2;
    const viewX = Math.max(0, Math.floor(this.cameraX - viewW / 2));
    const viewY = Math.max(0, Math.floor(this.cameraY - viewH / 2));

    if (this.mapCanvas) {
      ctx.imageSmoothingEnabled = false;
      const sx = viewX, sy = viewY, sw = viewW, sh = viewH;
      ctx.drawImage(
        this.mapCanvas,
        sx, sy, sw, sh,
        sx * scale + ox, sy * scale + oy, sw * scale, sh * scale
      );
    }

    // 绘制攻击特效
    for (const effect of this.effects) {
      if (effect.alpha <= 0) continue;
      ctx.fillStyle = effect.color.replace('1)', `${effect.alpha})`);
      for (const cellKey of effect.cells) {
        const cx = (cellKey % 300) * scale + ox;
        const cy = Math.floor(cellKey / 300) * scale + oy;
        ctx.fillRect(cx, cy, scale, scale);
      }
    }

    // 更新特效衰减
    this.effects = this.effects.filter(e => {
      e.alpha -= e.decay;
      return e.alpha > 0;
    });

    // 视线范围内的玩家排序（按Y轴保证遮挡关系）
    const sortedPlayers = [...this.players].filter(p => {
      const sx = p.x * scale + ox;
      const sy = p.y * scale + oy;
      return sx > -50 && sx < cw + 50 && sy > -50 && sy < ch + 50;
    }).sort((a, b) => a.y - b.y);

    // 预先构建 id → index 映射，避免 drawPlayer 中 O(n²) 的 indexOf
    const playerIndexMap = new Map();
    for (let i = 0; i < this.players.length; i++) {
      playerIndexMap.set(this.players[i].id, i);
    }

    // 绘制玩家
    for (const p of sortedPlayers) {
      this.drawPlayer(ctx, p, ox, oy, scale, playerIndexMap.get(p.id) || 0);
    }

    // 绘制小地图
    this.drawMinimap();
  },

  drawPlayer(ctx, p, ox, oy, scale, colorIdx) {
    const px = p.x * scale + ox;
    const py = p.y * scale + oy;
    const radius = scale * 2.0;
    const color = this.PLAYER_COLORS[(colorIdx || 0) % 6];

    // 阴影
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.arc(px + 1, py + 1, radius, 0, Math.PI * 2);
    ctx.fill();

    // 身体
    ctx.fillStyle = p.id === this.localPlayerId ? '#fff' : color;
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = p.id === this.localPlayerId ? '#f39c12' : color;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Emoji
    const emoji = this.getPlayerEmoji(p);
    ctx.font = `${radius * 1.2}px serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, px, py);

    // 朝向指示
    const faceAngle = p.facingAngle || 0;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + Math.cos(faceAngle) * radius * 1.8, py + Math.sin(faceAngle) * radius * 1.8);
    ctx.stroke();

    // HP条
    if (p.hp !== undefined && p.maxHp) {
      const barW = radius * 2.5;
      const barH = 3;
      const barY = py - radius - 6;
      const hpRatio = Math.max(0, p.hp / p.maxHp);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(px - barW / 2, barY, barW, barH);
      ctx.fillStyle = hpRatio > 0.5 ? '#2ecc71' : hpRatio > 0.25 ? '#f39c12' : '#e74c3c';
      ctx.fillRect(px - barW / 2, barY, barW * hpRatio, barH);
    }

    // 名字
    ctx.fillStyle = '#fff';
    ctx.font = '10px "Microsoft YaHei"';
    ctx.textAlign = 'center';
    ctx.fillText(p.name || '', px, py - radius - 10);

    // 中毒效果
    if (p.poisonTicks > 0) {
      ctx.fillStyle = 'rgba(0,255,0,0.3)';
      ctx.beginPath();
      ctx.arc(px, py, radius + 2, 0, Math.PI * 2);
      ctx.fill();
    }
  },

  getPlayerEmoji(p) {
    if (p.weaponId === 'knife') return '🔪';
    if (p.weaponId === 'spear') return '🗡️';
    if (p.weaponId === 'musket') return '🔫';
    if (p.weaponId === 'bow') return '🏹';
    if (p.weaponId === 'hammer') return '🔨';
    return '😎';
  },

  drawMinimap() {
    const mc = this.minimapCtx;
    const mw = 120, mh = 120;

    // 直接绘制预渲染的地形背景
    if (this.minimapBg) {
      mc.drawImage(this.minimapBg, 0, 0);
    } else {
      mc.clearRect(0, 0, mw, mh);
      mc.fillStyle = 'rgba(0,0,0,0.5)';
      mc.fillRect(0, 0, mw, mh);
    }

    if (!this.map) return;

    // 玩家位置（叠加在地形上）
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      const px = (p.x / 300) * mw;
      const py = (p.y / 300) * mh;
      mc.fillStyle = p.id === this.localPlayerId ? '#fff' : this.PLAYER_COLORS[i % 6];
      mc.fillRect(px - 1, py - 1, 3, 3);
    }
  },

  // 暴露cell坐标转换（使用逻辑像素，与 HiDPI 无关）
  screenToGrid(screenX, screenY) {
    const scale = 8;
    const ox = this._canvasW / 2 - this.cameraX * scale;
    const oy = this._canvasH / 2 - this.cameraY * scale;
    return {
      x: (screenX - ox) / scale,
      y: (screenY - oy) / scale,
    };
  },
};
