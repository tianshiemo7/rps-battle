// ==================== 客户端柏林噪声（与服务端一致） ====================

function mulberry32(seed) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Perlin2D {
  constructor(rng) {
    this.perm = new Uint8Array(512);
    this.gradX = new Float64Array(512);
    this.gradY = new Float64Array(512);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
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
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const p = this.perm;
    const aa = p[p[X] + Y];
    const ab = p[p[X] + Y + 1];
    const ba = p[p[X + 1] + Y];
    const bb = p[p[X + 1] + Y + 1];
    const x1 = this.dot(aa, xf, yf);
    const x2 = this.dot(ba, xf - 1, yf);
    const y1 = (x1 + u * (x2 - x1));
    const x3 = this.dot(ab, xf, yf - 1);
    const x4 = this.dot(bb, xf - 1, yf - 1);
    const y2 = (x3 + u * (x4 - x3));
    return (y1 + v * (y2 - y1)) * 0.5 + 0.5;
  }
}

function generateClientMap(seed) {
  const rng = mulberry32(seed);
  const perlin = new Perlin2D(rng);
  const map = new Uint8Array(300 * 300);

  // 团块式地形生成（与服务端一致）
  for (let y = 0; y < 300; y++) {
    for (let x = 0; x < 300; x++) {
      const elevation = perlin.noise(x / 45, y / 45) * 0.7
                      + perlin.noise(x / 22 + 200, y / 22 + 200) * 0.2
                      + perlin.noise(x / 8 + 400, y / 8 + 400) * 0.1;

      if (elevation > 0.62) {
        map[y * 300 + x] = 1; // 山
      } else if (elevation < 0.22) {
        map[y * 300 + x] = 2; // 水
      } else {
        map[y * 300 + x] = 0; // 平地
      }
    }
  }

  // 平滑：去除孤立单格
  const smoothed = new Uint8Array(300 * 300);
  for (let y = 0; y < 300; y++) {
    for (let x = 0; x < 300; x++) {
      const idx = y * 300 + x;
      const tile = map[idx];
      let wallCount = 0, waterCount = 0, groundCount = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= 300 || ny < 0 || ny >= 300) continue;
          const nt = map[ny * 300 + nx];
          if (nt === 1) wallCount++;
          else if (nt === 2) waterCount++;
          else groundCount++;
        }
      }
      const total = wallCount + waterCount + groundCount;
      if (tile === 1 && wallCount < total * 0.15) {
        smoothed[idx] = waterCount > groundCount ? 2 : 0;
      } else if (tile === 2 && waterCount < total * 0.15) {
        smoothed[idx] = wallCount > groundCount ? 1 : 0;
      } else {
        smoothed[idx] = tile;
      }
    }
  }
  for (let i = 0; i < 300 * 300; i++) map[i] = smoothed[i];

  return map;
}
