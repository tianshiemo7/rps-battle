// ==================== 柏林噪声地图生成 ====================
const { MAP_W, MAP_H, TILE_GROUND, TILE_WALL, TILE_WATER, TILE_PIT } = require('./constants');

// Mulberry32 确定性PRNG
function mulberry32(seed) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 2D Perlin noise 实现
class Perlin2D {
  constructor(rng) {
    this.perm = new Uint8Array(512);
    this.gradX = new Float64Array(512);
    this.gradY = new Float64Array(512);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    // Fisher-Yates shuffle with seeded RNG
    for (let i = 255; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      [p[i], p[j]] = [p[j], p[i]];
    }
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
      const angle = rng() * Math.PI * 2;
      this.gradX[i] = Math.cos(angle);
      this.gradY[i] = Math.sin(angle);
    }
  }

  dot(gi, x, y) {
    return this.gradX[gi] * x + this.gradY[gi] * y;
  }

  noise(x, y) {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    // Fade curves
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const p = this.perm;
    const aa = p[p[X] + Y];
    const ab = p[p[X] + Y + 1];
    const ba = p[p[X + 1] + Y];
    const bb = p[p[X + 1] + Y + 1];
    // Lerp
    const x1 = this.dot(aa, xf, yf);
    const x2 = this.dot(ba, xf - 1, yf);
    const y1 = (x1 + u * (x2 - x1));
    const x3 = this.dot(ab, xf, yf - 1);
    const x4 = this.dot(bb, xf - 1, yf - 1);
    const y2 = (x3 + u * (x4 - x3));
    // Normalize to [0, 1]
    return (y1 + v * (y2 - y1)) * 0.5 + 0.5;
  }
}

// 生成地图 — 团块式地形（山连山、水连水）
function generateMap(seed) {
  const rng = mulberry32(seed);
  const perlin = new Perlin2D(rng);
  const map = new Uint8Array(MAP_W * MAP_H);

  // 用大尺度柏林噪声模拟"海拔"：大山脉、大湖泊
  // 三层叠加：主地形(大)、次地形(中)、细节(小)
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      // 主地形：大尺度决定山脉/平原/湖泊分布 (features ~60-100 cells wide)
      const elevation = perlin.noise(x / 45, y / 45) * 0.7
                      + perlin.noise(x / 22 + 200, y / 22 + 200) * 0.2
                      + perlin.noise(x / 8 + 400, y / 8 + 400) * 0.1;

      // elevation 在 [0, 1] 区间
      if (elevation > 0.62) {
        // 高海拔 → 山（团块状山脉 ~18%）
        map[y * MAP_W + x] = TILE_WALL;
      } else if (elevation < 0.22) {
        // 低海拔 → 水（团块状湖泊/海洋 ~12%）
        map[y * MAP_W + x] = TILE_WATER;
      } else {
        // 中海拔 → 平地 ~70%
        map[y * MAP_W + x] = TILE_GROUND;
      }
    }
  }

  // 后处理：用细胞自动机平滑1轮，去除孤立单格
  const smoothed = new Uint8Array(MAP_W * MAP_H);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const idx = y * MAP_W + x;
      const tile = map[idx];

      // 统计周围5x5区域内各类地形数量
      let wallCount = 0, waterCount = 0, groundCount = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= MAP_W || ny < 0 || ny >= MAP_H) continue;
          const nt = map[ny * MAP_W + nx];
          if (nt === TILE_WALL) wallCount++;
          else if (nt === TILE_WATER) waterCount++;
          else groundCount++;
        }
      }
      const total = wallCount + waterCount + groundCount;

      // 孤立修正：如果周围同类太少，转为周围最多的类型
      if (tile === TILE_WALL && wallCount < total * 0.15) {
        smoothed[idx] = waterCount > groundCount ? TILE_WATER : TILE_GROUND;
      } else if (tile === TILE_WATER && waterCount < total * 0.15) {
        smoothed[idx] = wallCount > groundCount ? TILE_WALL : TILE_GROUND;
      } else {
        smoothed[idx] = tile;
      }
    }
  }

  // 将平滑结果写回
  for (let i = 0; i < MAP_W * MAP_H; i++) {
    map[i] = smoothed[i];
  }

  return map;
}

// 检查以(x,y)为中心、r为半径的区域是否全是平地
function isAreaClear(map, cx, cy, r) {
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H) return false;
      if (map[y * MAP_W + x] !== TILE_GROUND) return false;
    }
  }
  return true;
}

// 查找安全出生点（周围3格内无高山/水）
function findSpawnPositions(map, count) {
  const positions = [];
  const centerX = MAP_W / 2, centerY = MAP_H / 2;
  const baseRadius = Math.min(MAP_W, MAP_H) * 0.28;

  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 / count) * i;
    let bestX = centerX, bestY = centerY, bestDist = Infinity;
    const baseX = centerX + Math.cos(angle) * baseRadius;
    const baseY = centerY + Math.sin(angle) * baseRadius;

    // 螺旋搜索安全平地（周围3格无高山/水）
    for (let sr = 0; sr < 40; sr++) {
      for (let dy = -sr; dy <= sr; dy++) {
        for (let dx = -sr; dx <= sr; dx++) {
          if (Math.abs(dx) !== sr && Math.abs(dy) !== sr) continue;
          const x = Math.round(baseX + dx);
          const y = Math.round(baseY + dy);
          if (x < 5 || x >= MAP_W - 5 || y < 5 || y >= MAP_H - 5) continue;
          if (map[y * MAP_W + x] !== TILE_GROUND) continue;
          if (!isAreaClear(map, x, y, 3)) continue;
          let tooClose = false;
          for (const pos of positions) {
            if (Math.hypot(pos.x - x, pos.y - y) < 30) { tooClose = true; break; }
          }
          if (!tooClose) {
            const d = Math.hypot(baseX - x, baseY - y);
            if (d < bestDist) { bestX = x; bestY = y; bestDist = d; }
          }
        }
      }
      if (bestDist < Infinity) break;
    }
    // 兜底：如果找不到安全区，退而求其次
    if (bestDist === Infinity) {
      for (let y = 5; y < MAP_H - 5 && bestDist === Infinity; y++) {
        for (let x = 5; x < MAP_W - 5; x++) {
          if (map[y * MAP_W + x] === TILE_GROUND) {
            let tooClose = false;
            for (const pos of positions) {
              if (Math.hypot(pos.x - x, pos.y - y) < 30) { tooClose = true; break; }
            }
            if (!tooClose) { bestX = x; bestY = y; bestDist = 0; break; }
          }
        }
      }
    }
    positions.push({ x: bestX, y: bestY });
  }

  return positions;
}

module.exports = { mulberry32, Perlin2D, generateMap, findSpawnPositions };
