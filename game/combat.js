// ==================== 战斗结算 ====================
const {
  MAP_W, MAP_H,
  TILE_WALL, TILE_GROUND, TILE_WATER, TILE_PIT,
  BASE_SPEED,
  WEAPONS, EQUIPMENT, PASSIVES,
} = require('./constants');
const { getWeaponStats } = require('./cards');

// ==================== 移动与碰撞 ====================

function movePlayer(player, dx, dy, map, players) {
  const speed = player.speed || BASE_SPEED;
  // 水域减速
  let speedMult = 1;
  const currentTile = getTile(player.x, player.y, map);
  if (currentTile === TILE_WATER) {
    // 磐石免疫减速
    const hasSteadfast = player.passives.some(p => p.id === 'steadfast' && p.stacks > 0);
    if (!hasSteadfast) speedMult = 0.5;
  }

  // 100速度 = 6m/s = 30格/s, 每tick(50ms): speed/100*30*0.05 = speed*0.015
  const moveX = dx * speed * speedMult * 0.015;
  const moveY = dy * speed * speedMult * 0.015;

  const newX = player.x + moveX;
  const newY = player.y + moveY;

  // 碰撞检测（圆形碰撞，半径2格）
  const radius = 2.0;

  // 地图边界
  const clampedX = Math.max(radius, Math.min(MAP_W - 1 - radius, newX));
  const clampedY = Math.max(radius, Math.min(MAP_H - 1 - radius, newY));

  // 障碍物碰撞
  let finalX = clampedX, finalY = clampedY;
  if (isWall(clampedX, clampedY, map, radius)) {
    // 尝试仅X轴移动
    if (!isWall(clampedX, player.y, map, radius)) {
      finalX = clampedX;
      finalY = player.y;
    } else if (!isWall(player.x, clampedY, map, radius)) {
      finalX = player.x;
      finalY = clampedY;
    } else {
      // 卡住，不移动
      finalX = player.x;
      finalY = player.y;
    }
  }

  // 玩家间碰撞（推开）
  for (const other of players) {
    if (other === player || !other.alive) continue;
    const dist = Math.hypot(finalX - other.x, finalY - other.y);
    const minDist = radius * 2;
    if (dist < minDist && dist > 0.001) {
      const overlap = minDist - dist;
      const nx = (finalX - other.x) / dist;
      const ny = (finalY - other.y) / dist;
      finalX += nx * overlap * 0.5;
      finalY += ny * overlap * 0.5;
    }
  }

  player.x = finalX;
  player.y = finalY;
  return { died: false };
}

function isWall(x, y, map, r) {
  const checks = [[0, 0], [-r, 0], [r, 0], [0, -r], [0, r]];
  for (const [dx, dy] of checks) {
    const cx = Math.round(x + dx);
    const cy = Math.round(y + dy);
    if (cx < 0 || cx >= MAP_W || cy < 0 || cy >= MAP_H) return true;
    if (map[cy * MAP_W + cx] === TILE_WALL) return true;
  }
  return false;
}

function getTile(x, y, map) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= MAP_W || iy < 0 || iy >= MAP_H) return TILE_WALL;
  return map[iy * MAP_W + ix];
}

// ==================== AoE 判定 ====================

function getAoeCells(attacker, weaponStats, map) {
  const cells = new Set();
  const { range, aoe, aoeSize } = weaponStats;
  const ax = attacker.x, ay = attacker.y;
  const angle = attacker.facingAngle || 0;
  const cos = Math.cos(angle), sin = Math.sin(angle);

  switch (aoe) {
    case 'cone180': {
      // 前方180°扇形
      for (let r = 1; r <= range; r++) {
        const arcWidth = Math.ceil(r * 0.8);
        for (let w = -arcWidth; w <= arcWidth; w++) {
          const px = ax + cos * r + sin * w * 0.5;
          const py = ay + sin * r - cos * w * 0.5;
          const ix = Math.round(px), iy = Math.round(py);
          if (ix >= 0 && ix < MAP_W && iy >= 0 && iy < MAP_H) {
            // 检测墙体遮挡
            const midX = ax + cos * (r / 2);
            const midY = ay + sin * (r / 2);
            if (!rayBlocked(ax, ay, px, py, map)) {
              cells.add(iy * MAP_W + ix);
            }
          }
        }
      }
      break;
    }
    case 'line': {
      // 直线（宽1格，长range）
      for (let r = 0; r <= range; r++) {
        const px = ax + cos * r;
        const py = ay + sin * r;
        const ix = Math.round(px), iy = Math.round(py);
        if (ix < 0 || ix >= MAP_W || iy < 0 || iy >= MAP_H) break;
        if (map[iy * MAP_W + ix] === TILE_WALL) {
          cells.add(iy * MAP_W + ix);
          break; // 遇到墙停止
        }
        cells.add(iy * MAP_W + ix);
        // 宽度扩展
        if (aoeSize > 1) {
          for (let w = 1; w <= Math.floor(aoeSize / 2); w++) {
            const lx = Math.round(px + sin * w);
            const ly = Math.round(py - cos * w);
            if (lx >= 0 && lx < MAP_W && ly >= 0 && ly < MAP_H && map[ly * MAP_W + lx] !== TILE_WALL) {
              cells.add(ly * MAP_W + lx);
            }
            const rx = Math.round(px - sin * w);
            const ry = Math.round(py + cos * w);
            if (rx >= 0 && rx < MAP_W && ry >= 0 && ry < MAP_H && map[ry * MAP_W + rx] !== TILE_WALL) {
              cells.add(ry * MAP_W + rx);
            }
          }
        }
      }
      break;
    }
    case 'targeted': {
      // 射线单体：沿方向找第一个碰到的活物
      for (let r = 1; r <= range; r++) {
        const px = ax + cos * r;
        const py = ay + sin * r;
        const ix = Math.round(px), iy = Math.round(py);
        if (ix < 0 || ix >= MAP_W || iy < 0 || iy >= MAP_H) break;
        if (map[iy * MAP_W + ix] === TILE_WALL) break;
        cells.add(iy * MAP_W + ix);
        break; // 单体只取第一格（在findTargets中判断命中）
      }
      break;
    }
    case 'self3x3': {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ix = Math.round(ax + dx);
          const iy = Math.round(ay + dy);
          if (ix >= 0 && ix < MAP_W && iy >= 0 && iy < MAP_H) {
            cells.add(iy * MAP_W + ix);
          }
        }
      }
      break;
    }
  }

  return cells;
}

function rayBlocked(x0, y0, x1, y1, map) {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const ix = Math.round(x0 + (x1 - x0) * t);
    const iy = Math.round(y0 + (y1 - y0) * t);
    if (ix < 0 || ix >= MAP_W || iy < 0 || iy >= MAP_H) return true;
    if (map[iy * MAP_W + ix] === TILE_WALL) return true;
  }
  return false;
}

// 在 AoE 格子里找目标玩家
function findTargetsInCells(cells, attacker, players) {
  const targets = [];
  for (const other of players) {
    if (other === attacker || !other.alive) continue;
    const ix = Math.round(other.x);
    const iy = Math.round(other.y);
    if (cells.has(iy * MAP_W + ix)) {
      targets.push(other);
    }
  }
  return targets;
}

// ==================== 伤害结算 ====================

function resolveAttack(attacker, target, weaponStats, players, map, now) {
  const events = [];
  const wp = weaponStats;
  let baseDmg = wp.damage;

  // 残暴：+5×层数
  const brutalityP = attacker.passives.find(p => p.id === 'brutality');
  if (brutalityP) baseDmg += 5 * brutalityP.stacks;

  // 愤怒：无视格挡
  const furyP = attacker.passives.find(p => p.id === 'fury');
  let effectiveBlock = 0;
  if (!furyP) {
    effectiveBlock = target.block || 0;
  }

  let actualDmg = Math.max(1, baseDmg - effectiveBlock);

  // 暴击：20%×层数
  const critP = attacker.passives.find(p => p.id === 'critical');
  if (critP && Math.random() < 0.20 * critP.stacks) {
    actualDmg *= 2;
    events.push({ type: 'crit', target: attacker.id });
  }

  // 闪避：15%×层数
  const dodgeP = target.passives.find(p => p.id === 'dodge');
  if (dodgeP && Math.random() < 0.15 * dodgeP.stacks) {
    events.push({ type: 'dodge', target: target.id });
    return { damage: 0, events }; // 完全闪避
  }

  // 适应：同源减伤
  const adaptP = target.passives.find(p => p.id === 'adaptation');
  if (adaptP) {
    if (target.lastHitBy === attacker.id && now - target.lastHitTime < 3000) {
      actualDmg = Math.max(1, actualDmg - adaptP.stacks);
      events.push({ type: 'adapt', target: target.id, reduction: adaptP.stacks });
    }
    target.lastHitBy = attacker.id;
    target.lastHitTime = now;
  }

  // 藤甲：双方各+1伤害
  const attackerVine = attacker.equipment && attacker.equipment.id === 'vineArmor';
  const targetVine = target.equipment && target.equipment.id === 'vineArmor';
  if (attackerVine || targetVine) {
    actualDmg += 1;
    events.push({ type: 'vine', target: target.id });
  }

  // 冲刺：目标受+2伤害
  const sprintP = target.passives.find(p => p.id === 'sprint');
  if (sprintP) {
    actualDmg += 2;
  }

  actualDmg = Math.max(1, Math.round(actualDmg));

  // 连击：多次攻击
  const comboP = attacker.passives.find(p => p.id === 'combo');
  const hitCount = comboP ? 1 + comboP.stacks : 1;
  const perHitDmg = Math.ceil(actualDmg / hitCount);

  let totalDmg = 0;
  for (let i = 0; i < hitCount; i++) {
    totalDmg += perHitDmg;
    target.hp -= perHitDmg;

    // 毒刃
    const poisonP = attacker.passives.find(p => p.id === 'poison');
    if (poisonP) {
      target.poisonTicks = 3;
      target.poisonDamage = 3 * poisonP.stacks;
    }
  }

  // 命中后效果
  // 吸血
  const vampireP = attacker.passives.find(p => p.id === 'vampire');
  if (vampireP) {
    const heal = 2 * vampireP.stacks;
    attacker.hp = Math.min(attacker.maxHp, attacker.hp + heal);
    events.push({ type: 'vampire', target: attacker.id, heal });
  }

  // 荆棘
  const thornsP = target.passives.find(p => p.id === 'thorns');
  if (thornsP) {
    const thornDmg = 3 * thornsP.stacks;
    attacker.hp -= thornDmg;
    events.push({ type: 'thorns', target: attacker.id, damage: thornDmg });
  }

  // 愤怒：攻击方受+3伤害
  if (furyP) {
    attacker.hp -= 3;
    events.push({ type: 'fury', target: attacker.id, damage: 3 });
  }

  // 反击
  const counterP = target.passives.find(p => p.id === 'counter');
  if (counterP) {
    const counterDmg = 5;
    attacker.hp -= counterDmg;
    events.push({ type: 'counter', target: attacker.id, damage: counterDmg });
    // 反击可以触发连击
    if (target.passives.find(p => p.id === 'combo')) {
      const extraHits = target.passives.find(p => p.id === 'combo').stacks;
      for (let i = 0; i < extraHits; i++) {
        attacker.hp -= 3;
      }
    }
  }

  // 残暴：攻击方受额外伤害
  if (brutalityP) {
    attacker.hp -= 2 * brutalityP.stacks;
  }

  // 检查死亡
  if (target.hp <= 0) {
    target.hp = 0;
    target.alive = false;
    events.push({ type: 'death', target: target.id, killer: attacker.id });
  }
  if (attacker.hp <= 0) {
    attacker.hp = 0;
    attacker.alive = false;
    events.push({ type: 'death', target: attacker.id, killer: target.id });
  }

  return { damage: totalDmg, events };
}

// ==================== 每秒 tick 效果 ====================

function applyPerSecondEffects(player, players) {
  const events = [];

  // 毒伤
  if (player.poisonTicks > 0) {
    player.hp -= player.poisonDamage;
    player.poisonTicks--;
    events.push({ type: 'poison', target: player.id, damage: player.poisonDamage });
    if (player.hp <= 0) {
      player.hp = 0;
      player.alive = false;
      events.push({ type: 'death', target: player.id, killer: null });
    }
  }

  // 回复
  const regenP = player.passives.find(p => p.id === 'regeneration');
  if (regenP && player.alive) {
    const heal = 3 * regenP.stacks;
    player.hp = Math.min(player.maxHp, player.hp + heal);
  }

  return events;
}

// 适应衰减
function checkAdaptationDecay(player, now) {
  const adaptP = player.passives.find(p => p.id === 'adaptation');
  if (adaptP && player.lastHitTime && now - player.lastHitTime > 3000) {
    player.lastHitBy = null;
  }
}

module.exports = {
  movePlayer,
  getTile,
  getAoeCells,
  findTargetsInCells,
  resolveAttack,
  applyPerSecondEffects,
  checkAdaptationDecay,
};
