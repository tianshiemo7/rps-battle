// ==================== UI 管理 ====================

const UI = {
  myToken: null,
  roomCode: null,
  isHost: false,
  players: [],
  roundWins: {},

  // ========== 大厅 ==========
  showLobby() {
    document.getElementById('lobby').style.display = 'flex';
    document.getElementById('waiting-area').style.display = 'none';
    document.getElementById('game-area').style.display = 'none';
    document.getElementById('card-pick-overlay').style.display = 'none';
    document.getElementById('cards-reveal-overlay').style.display = 'none';
    document.getElementById('round-result-overlay').style.display = 'none';
    document.getElementById('game-over-overlay').style.display = 'none';
    document.getElementById('room-badge').style.display = 'none';
    document.getElementById('create-room-btn').disabled = false;
    document.getElementById('join-room-btn').disabled = false;
  },

  showWaiting() {
    document.getElementById('lobby').style.display = 'none';
    document.getElementById('waiting-area').style.display = 'flex';
    document.getElementById('game-area').style.display = 'none';
    document.getElementById('room-badge').style.display = 'inline-block';
    document.getElementById('room-badge').textContent = '房间 ' + this.roomCode;
  },

  showGame() {
    document.getElementById('lobby').style.display = 'none';
    document.getElementById('waiting-area').style.display = 'none';
    document.getElementById('game-area').style.display = 'block';
    document.getElementById('room-badge').style.display = 'inline-block';
    document.getElementById('room-badge').textContent = '房间 ' + this.roomCode;
  },

  // ========== 等待玩家列表 ==========
  updateWaitingPlayers(players) {
    this.players = players;
    const el = document.getElementById('player-list-waiting');
    if (!players.length) {
      el.innerHTML = '<div style="color:#666;text-align:center;padding:12px;">等待玩家加入...</div>';
      return;
    }
    el.innerHTML = players.map((p, i) => {
      const host = p.isHost ? '<span class="player-badge host">房主</span>' : '';
      const off = !p.isOnline ? '<span class="player-badge offline">离线</span>' : '';
      const readyBadge = p.ready
        ? '<span class="player-badge ready">已准备</span>'
        : '<span class="player-badge not-ready">未准备</span>';
      return `<div class="player-item-waiting">
        <div class="player-dot p${i+1}" style="opacity:${p.isOnline===false?0.3:1}"></div>
        <div class="player-info">
          <div class="player-name">${p.name} ${host} ${off}</div>
          <div class="player-status">${readyBadge}</div>
        </div>
      </div>`;
    }).join('');

    const me = players.find(p => this.myToken && p.token === this.myToken);
    if (me) {
      const btn = document.getElementById('ready-btn');
      btn.textContent = me.ready ? '⏳ 等待中...' : '✅ 准备';
      btn.className = me.ready ? 'btn btn-dice' : 'btn btn-success';
    }
  },

  updateConfig(config) {
    document.getElementById('config-display').innerHTML =
      `<div style="text-align:center;color:#f39c12;font-size:13px;margin-top:8px;">
        ${config.totalRounds}回合 | 每轮${config.roundDuration}秒
      </div>`;
  },

  // ========== 卡片选择 ==========
  showCardPick(drawnCards, isFirstRound) {
    document.getElementById('card-pick-overlay').style.display = 'flex';
    document.getElementById('card-pick-title').textContent =
      `🃏 选择你的卡牌 (第${Game.round}回合)`;
    document.getElementById('card-pick-hint').textContent = isFirstRound
      ? '第一回必须选择1张武器牌 + 2张其他牌'
      : '选择3张卡牌';

    const container = document.getElementById('card-pick-container');
    container.innerHTML = '';
    this._selectedCards = [];
    this._mandatoryWeapon = isFirstRound ? drawnCards.find(id => getCardType(id) === 'weapon') : null;

    for (const cardId of drawnCards) {
      const info = getCardInfo(cardId);
      if (!info) continue;
      const cardEl = document.createElement('div');
      cardEl.className = 'card-item';
      cardEl.dataset.cardId = cardId;
      if (this._mandatoryWeapon && cardId === this._mandatoryWeapon) {
        cardEl.classList.add('mandatory', 'selected');
        this._selectedCards.push(cardId);
      }
      cardEl.innerHTML = this._renderCardHTML(info, cardId);
      cardEl.addEventListener('click', () => this._toggleCard(cardEl, cardId));
      container.appendChild(cardEl);
    }

    this._updateCardConfirmBtn(isFirstRound);
    document.getElementById('card-confirm-btn').onclick = () => this._confirmCards();
    this._startCardPickTimer(20);
  },

  _renderCardHTML(info, cardId) {
    const typeBadge = {
      weapon: '<span class="card-type-badge weapon">武器</span>',
      equipment: '<span class="card-type-badge equipment">装备</span>',
      passive: '<span class="card-type-badge passive">被动</span>',
    }[info.type] || '';

    let statsHTML = '';
    if (info.type === 'weapon') {
      statsHTML = `<div class="card-stats">射程:${info.range} 伤害:${info.damage} CD:${info.cooldown/1000}s</div>`;
    }

    // 检查已有卡牌状态
    let statusHTML = '';
    const existingWeapon = Game.myLoadout?.weapon;
    const existingEquip = Game.myLoadout?.equipment;
    const existingPassive = Game.myLoadout?.passives?.find(p => p.id === cardId);

    if (info.type === 'weapon' && existingWeapon) {
      if (existingWeapon.id === cardId) {
        statusHTML = `<div class="card-level">当前: Lv${existingWeapon.level} → Lv${existingWeapon.level+1}</div>`;
      } else {
        statusHTML = `<div class="card-level" style="color:#e74c3c;">将替换: ${getCardInfo(existingWeapon.id)?.emoji||''} Lv${existingWeapon.level}</div>`;
      }
    }
    if (info.type === 'equipment' && existingEquip) {
      if (existingEquip.id === cardId) {
        statusHTML = `<div class="card-level">升级: Lv${existingEquip.level} → Lv${existingEquip.level+1}</div>`;
      } else {
        statusHTML = `<div class="card-level" style="color:#e74c3c;">将替换装备</div>`;
      }
    }
    if (info.type === 'passive' && existingPassive) {
      const max = info.maxStacks || 999;
      if (existingPassive.stacks < max) {
        statusHTML = `<div class="card-level">层数: ${existingPassive.stacks} → ${existingPassive.stacks+1}</div>`;
      } else {
        statusHTML = `<div class="card-level" style="color:#e74c3c;">已达上限</div>`;
      }
    }

    return `
      <div class="card-emoji">${info.emoji}</div>
      <div class="card-name">${info.name}</div>
      ${typeBadge}
      ${statsHTML}
      <div class="card-desc">${info.desc}</div>
      ${statusHTML}
    `;
  },

  _toggleCard(cardEl, cardId) {
    if (this._mandatoryWeapon && cardId === this._mandatoryWeapon) return; // 强制武器不可取消

    const idx = this._selectedCards.indexOf(cardId);
    if (idx >= 0) {
      this._selectedCards.splice(idx, 1);
      cardEl.classList.remove('selected');
    } else {
      if (this._selectedCards.length >= 3) {
        // 移除第一个非强制选择
        for (let i = 0; i < this._selectedCards.length; i++) {
          if (this._selectedCards[i] !== this._mandatoryWeapon) {
            const oldEl = document.querySelector(`.card-item[data-card-id="${this._selectedCards[i]}"]`);
            if (oldEl) oldEl.classList.remove('selected');
            this._selectedCards.splice(i, 1);
            break;
          }
        }
      }
      this._selectedCards.push(cardId);
      cardEl.classList.add('selected');
    }

    const isFirstRound = !!this._mandatoryWeapon;
    this._updateCardConfirmBtn(isFirstRound);
  },

  _updateCardConfirmBtn(isFirstRound) {
    const btn = document.getElementById('card-confirm-btn');
    const count = this._selectedCards.length;
    const hasWeapon = this._selectedCards.some(id => getCardType(id) === 'weapon');
    let valid = count === 3;
    if (isFirstRound) valid = valid && hasWeapon;
    btn.textContent = `确认选择 (${count}/3)`;
    btn.disabled = !valid;
    if (!valid && count === 3 && isFirstRound && !hasWeapon) {
      btn.textContent = '必须选择1张武器牌!';
    }
  },

  _startCardPickTimer(seconds) {
    clearInterval(this._cardTimer);
    let remaining = seconds;
    document.getElementById('card-pick-timer').textContent = `剩余时间: ${remaining}s`;
    this._cardTimer = setInterval(() => {
      remaining--;
      document.getElementById('card-pick-timer').textContent = `剩余时间: ${remaining}s`;
      if (remaining <= 0) clearInterval(this._cardTimer);
    }, 1000);
  },

  _confirmCards() {
    if (this._selectedCards.length !== 3) return;
    clearInterval(this._cardTimer);
    // 交给 main.js 发送
    if (this.onCardConfirm) this.onCardConfirm([...this._selectedCards]);
    document.getElementById('card-pick-overlay').style.display = 'none';
  },

  // ========== 卡牌揭示 ==========
  showCardsReveal(loadouts) {
    document.getElementById('cards-reveal-overlay').style.display = 'flex';
    const container = document.getElementById('reveal-container');
    container.innerHTML = loadouts.map(l => {
      const wep = l.weapon ? getCardInfo(l.weapon.id) : null;
      const eq = l.equipment ? getCardInfo(l.equipment.id) : null;
      const pass = l.passives?.map(p => {
        const info = getCardInfo(p.id);
        return info ? `${info.emoji}${info.name}×${p.stacks}` : '';
      }).filter(Boolean).join('<br>') || '无';

      return `<div class="reveal-player">
        <div class="reveal-player-name">${l.name}</div>
        <div class="reveal-loadout">
          <div>武器: ${wep ? wep.emoji + wep.name + ' Lv' + l.weapon.level : '无'}</div>
          <div>装备: ${eq ? eq.emoji + eq.name : '无'}</div>
          <div>被动:<br>${pass}</div>
          <div style="margin-top:4px;">HP: ${l.maxHp}</div>
        </div>
      </div>`;
    }).join('');

    // 1.5秒后关闭
    setTimeout(() => {
      document.getElementById('cards-reveal-overlay').style.display = 'none';
    }, 1500);
  },

  // ========== 击杀信息 ==========
  addKillMessage(killerName, victimName, weaponId, cause) {
    const feed = document.getElementById('kill-feed');
    const msg = document.createElement('div');
    msg.className = 'kill-msg';

    let text = '';
    if (cause === 'pit') text = `🕳️ ${victimName} 掉入深坑`;
    else if (cause === 'poison') text = `☠️ ${victimName} 被毒死`;
    else if (cause === 'disconnect') text = `🔌 ${victimName} 断开连接`;
    else {
      const wepInfo = weaponId ? getCardInfo(weaponId) : null;
      text = `${killerName || '?'} ${wepInfo?.emoji||'⚔️'} 击杀 ${victimName}`;
    }

    msg.textContent = text;
    feed.appendChild(msg);
    // 限制数量
    while (feed.children.length > 5) feed.removeChild(feed.firstChild);
    // 自动清除
    setTimeout(() => msg.remove(), 3000);
  },

  // ========== 回合结果 ==========
  showRoundResult(data) {
    document.getElementById('round-result-overlay').style.display = 'flex';
    document.getElementById('round-winner-display').innerHTML = data.winner
      ? `<h3 style="color:#f39c12;">🏆 ${data.winner.name} 赢得第${data.round}回合!</h3>`
      : `<h3 style="color:#aaa;">回合结束 - 无人生还</h3>`;

    const standingsEl = document.getElementById('round-standings');
    standingsEl.innerHTML = data.standings.map((s, i) => {
      const rankClass = i === 0 ? 'rank1' : '';
      return `<div class="standing-row ${rankClass}">
        <span class="standing-rank">#${i+1}</span>
        <span class="standing-name">${s.name}</span>
        <span class="standing-stats">🏆${s.roundWins||0} ⚔️${s.kills||0} 💀${s.deaths||0}</span>
      </div>`;
    }).join('');

    // 5秒后关闭（交给外部控制）
  },

  hideRoundResult() {
    document.getElementById('round-result-overlay').style.display = 'none';
  },

  // ========== 游戏结束 ==========
  showGameOver(data) {
    document.getElementById('game-over-overlay').style.display = 'flex';
    document.getElementById('game-over-emoji').textContent = '🏆';
    document.getElementById('game-over-text').textContent = data.winner
      ? `${data.winner.name} 获得最终胜利!`
      : '游戏结束';

    const stEl = document.getElementById('final-standings');
    stEl.innerHTML = data.standings.map(s => {
      const rankClass = s.rank === 1 ? 'rank1' : '';
      return `<div class="standing-row ${rankClass}">
        <span class="standing-rank">#${s.rank}</span>
        <span class="standing-name">${s.name}</span>
        <span class="standing-stats">🏆${s.roundWins} ⚔️${s.kills} 💀${s.deaths}</span>
      </div>`;
    }).join('');
  },

  hideGameOver() {
    document.getElementById('game-over-overlay').style.display = 'none';
  },

  // ========== HUD ==========
  updateHUD(round, timeLeft, aliveCount, players) {
    document.getElementById('hud-round').textContent = `第 ${round} 回合`;
    document.getElementById('hud-timer').textContent = `⏱ ${Math.ceil(timeLeft)}s`;
    document.getElementById('hud-alive').textContent = `👥 ${aliveCount}人存活`;

    // 玩家状态
    const statsEl = document.getElementById('hud-player-stats');
    statsEl.innerHTML = players.map((p, i) => {
      const hpPct = p.maxHp ? Math.round(p.hp / p.maxHp * 100) : 0;
      const hpColor = hpPct > 50 ? '#2ecc71' : hpPct > 25 ? '#f39c12' : '#e74c3c';
      return `<div style="display:flex;align-items:center;gap:6px;margin:2px 0;">
        <span style="color:${Renderer.PLAYER_COLORS[i%6]};font-size:11px;">●</span>
        <span style="font-size:11px;min-width:50px;">${p.name}</span>
        <span style="font-size:10px;color:${hpColor};">HP:${Math.round(p.hp)}</span>
      </div>`;
    }).join('');
  },

  // ========== 工具 ==========
  updateConnectionStatus(connected) {
    document.getElementById('connection-status').textContent = connected ? '🟢 已连接' : '🔴 未连接';
    document.getElementById('connection-status').style.color = connected ? '#2ecc71' : '#e74c3c';
  },

  showError(msg) {
    // 复用单一错误提示元素，防止 DOM 堆积
    if (!this._errorEl) {
      this._errorEl = document.createElement('div');
      this._errorEl.style.cssText = 'position:fixed;top:80px;left:50%;transform:translateX(-50%);background:#e74c3c;color:#fff;padding:8px 20px;border-radius:8px;z-index:200;font-size:13px;pointer-events:none;';
      document.body.appendChild(this._errorEl);
    }
    this._errorEl.textContent = msg;
    this._errorEl.style.display = 'block';
    clearTimeout(this._errorTimer);
    this._errorTimer = setTimeout(() => {
      if (this._errorEl) this._errorEl.style.display = 'none';
    }, 3000);
  },
};
