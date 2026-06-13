// ==================== 游戏主循环 (20Hz) ====================
const {
  TICK_RATE, ROUND_DURATION, CARD_PICK_TIMEOUT,
} = require('./constants');
const {
  movePlayer, getAoeCells, findTargetsInCells,
  resolveAttack, applyPerSecondEffects, checkAdaptationDecay,
} = require('./combat');
const {
  drawCards, applyCards, recalcPlayerStats, getWeaponStats,
} = require('./cards');
const { generateMap, findSpawnPositions } = require('./mapgen');
const crypto = require('crypto');

// ==================== 辅助 ====================
function genToken() {
  return crypto.randomBytes(8).toString('hex');
}

function createPlayer(id, name, isHost) {
  return {
    id, name,
    token: genToken(),
    isOnline: true,
    isHost: !!isHost,
    ready: false,
    alive: true,
    x: 0, y: 0, facingAngle: 0,
    hp: 100, maxHp: 100, speed: 100, block: 0,
    weapon: null, equipment: null, passives: [],
    deck: [], drawnCards: [], weaponCooldown: 0,
    lastHitBy: null, lastHitTime: 0,
    poisonTicks: 0, poisonDamage: 0,
    kills: 0, deaths: 0, roundWins: 0,
  };
}

function getPublicPlayer(p, includeDetail) {
  const base = {
    id: p.id, name: p.name,
    isOnline: p.isOnline !== false,
    isHost: p.isHost, ready: p.ready, alive: p.alive,
    weapon: p.weapon, equipment: p.equipment,
    passives: p.passives,
    hp: p.hp, maxHp: p.maxHp,
    kills: p.kills, deaths: p.deaths,
    roundWins: p.roundWins,
  };
  if (includeDetail) {
    base.drawnCards = [...p.drawnCards];
    base.x = p.x; base.y = p.y;
  }
  return base;
}

// ==================== 游戏流程 ====================

function startPregame(room, io) {
  room.phase = 'cardpick';
  room.mapSeed = crypto.randomBytes(4).readUInt32BE();
  room.map = generateMap(room.mapSeed);
  room.currentRound = 0;
  room.scores = {};

  // 初始化每个玩家的牌堆
  const seed2 = crypto.randomBytes(4).readUInt32BE();
  const rng = require('./mapgen').mulberry32(seed2);
  const { initDeck, shuffle } = require('./cards');

  for (const p of room.players) {
    p.deck = initDeck(rng, room.config.totalRounds);
    p.kills = 0;
    p.deaths = 0;
    p.roundWins = 0;
  }

  io.to(room.code).emit('game-started', {
    mapSeed: room.mapSeed,
    config: room.config,
  });

  // 短暂延迟后开始第一轮
  setTimeout(() => startCardPick(room, io), 500);
}

function startCardPick(room, io) {
  room.phase = 'cardpick';
  room.currentRound++;
  room.cardPickStartTime = Date.now();
  room.cardsRevealed = false;
  room.pickedPlayers = new Set();

  const isFirstRound = room.currentRound === 1;

  for (const p of room.players) {
    // 每轮所有玩家重新参战（startRoundBattle 会统一复活，这里必须也给他们发牌）
    p.alive = true;
    p.drawnCards = [];
    p.ready = false;
    // 清除旧断线定时器（新阶段会重新设置）
    if (p._disconnectTimer) { clearTimeout(p._disconnectTimer); p._disconnectTimer = null; }

    const { drawn } = drawCards(p.deck, isFirstRound);
    p.drawnCards = drawn;

    io.to(p.id).emit('round-start', {
      round: room.currentRound,
      drawnCards: drawn,
      isFirstRound,
      players: room.players.map(getPublicPlayer),
      scores: { ...room.scores },
    });
  }

  // 选牌超时
  clearTimeout(room.cardPickTimer);
  room.cardPickTimer = setTimeout(() => {
    if (room.phase === 'cardpick') {
      autoPickCards(room, io);
    }
  }, CARD_PICK_TIMEOUT * 1000);
}

function autoPickCards(room, io) {
  const crypto = require('crypto');
  const { getCardType } = require('./constants');

  for (const p of room.players) {
    if (room.pickedPlayers.has(p.id)) continue;

    const isFirstRound = room.currentRound === 1;
    const cards = [...p.drawnCards];

    // 随机洗牌后取3张
    for (let i = cards.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }

    let picks = cards.slice(0, 3);

    // 第一轮确保有1把武器
    if (isFirstRound) {
      const hasWeapon = picks.some(id => getCardType(id) === 'weapon');
      if (!hasWeapon) {
        // 找一把武器替换掉第三张非武器
        const wepIdx = cards.findIndex((id, i) => i >= 3 && getCardType(id) === 'weapon');
        if (wepIdx >= 0) {
          picks[2] = cards[wepIdx];
        }
      }
    }

    processCardPick(room, p, picks, io);
  }
}

function processCardPick(room, player, selectedIds, io) {
  if (room.pickedPlayers.has(player.id)) return;
  if (selectedIds.length !== 3) return;

  // 第一轮必须选武器
  if (room.currentRound === 1) {
    const hasWeapon = selectedIds.some(id => {
      const t = require('./constants').getCardType(id);
      return t === 'weapon';
    });
    if (!hasWeapon) return;
  }

  // 验证牌都在 drawnCards 中（先验证全部，再统一移除，防止验证失败损坏手牌）
  for (const id of selectedIds) {
    if (!player.drawnCards.includes(id)) return;
  }
  for (const id of selectedIds) {
    const idx = player.drawnCards.indexOf(id);
    player.drawnCards.splice(idx, 1); // 移除选中
  }

  // 未选中的牌回牌堆
  player.deck.push(...player.drawnCards);
  player.drawnCards = [];

  // 应用卡牌
  applyCards(player, selectedIds);
  recalcPlayerStats(player);

  room.pickedPlayers.add(player.id);
  io.to(player.id).emit('card-picked', { success: true });

  // 广播谁已选好
  io.to(room.code).emit('player-pick-status', {
    picked: [...room.pickedPlayers],
    total: room.players.filter(p => p.alive).length,
  });

  // 所有人都选好了
  const alivePlayers = room.players.filter(p => p.alive);
  if (alivePlayers.every(p => room.pickedPlayers.has(p.id))) {
    revealCardsAndStartRound(room, io);
  }
}

function revealCardsAndStartRound(room, io) {
  room.cardsRevealed = true;
  clearTimeout(room.cardPickTimer);

  // 广播每个人的装备
  const loadouts = room.players.map(p => ({
    id: p.id,
    name: p.name,
    weapon: p.weapon,
    equipment: p.equipment,
    passives: p.passives,
    maxHp: p.maxHp,
  }));
  io.to(room.code).emit('cards-revealed', { players: loadouts });

  // 1.5秒后开始战斗
  setTimeout(() => startRoundBattle(room, io), 1500);
}

function startRoundBattle(room, io) {
  room.phase = 'playing';
  room.roundStartTime = Date.now();
  room.inputQueue = {};

  // 重置所有玩家战斗状态
  const spawns = findSpawnPositions(room.map, room.players.length);
  for (let i = 0; i < room.players.length; i++) {
    const p = room.players[i];
    p.alive = true;
    p.hp = p.maxHp;
    p.weaponCooldown = 0;
    p.lastHitBy = null;
    p.lastHitTime = 0;
    p.poisonTicks = 0;
    p.poisonDamage = 0;
    p.x = spawns[i]?.x || 150;
    p.y = spawns[i]?.y || 150;
    p.facingAngle = (Math.PI * 2 / room.players.length) * i;
    room.inputQueue[p.id] = { keys: {}, mouseAngle: p.facingAngle, attack: false };
  }

  const spawnData = room.players.map(p => ({
    id: p.id, name: p.name, x: p.x, y: p.y, facingAngle: p.facingAngle,
  }));

  io.to(room.code).emit('round-begin', {
    round: room.currentRound,
    players: spawnData,
    roundTime: ROUND_DURATION,
  });

  // 启动游戏循环
  startGameLoop(room, io);
}

function startGameLoop(room, io) {
  clearInterval(room.loopTimer);
  let tickCount = 0;

  room.loopTimer = setInterval(() => {
    tickCount++;
    const now = Date.now();
    const elapsed = (now - room.roundStartTime) / 1000;

    // 处理所有存活玩家的输入
    for (const p of room.players) {
      if (!p.alive) continue;
      const input = room.inputQueue[p.id];
      if (!input) continue;

      // 更新朝向
      if (input.mouseAngle !== undefined) {
        p.facingAngle = input.mouseAngle;
      }

      // 移动
      const keys = input.keys || {};
      let dx = 0, dy = 0;
      if (keys.w || keys.W) dy -= 1;
      if (keys.s || keys.S) dy += 1;
      if (keys.a || keys.A) dx -= 1;
      if (keys.d || keys.D) dx += 1;
      // 归一化
      const len = Math.hypot(dx, dy);
      if (len > 0) { dx /= len; dy /= len; }

      movePlayer(p, dx, dy, room.map, room.players);

      // 攻击
      if (input.attack && p.weaponCooldown <= 0) {
        const wp = getWeaponStats(p);
        if (wp) {
          const cells = getAoeCells(p, wp, room.map);
          const targets = findTargetsInCells(cells, p, room.players);

          for (const target of targets) {
            const result = resolveAttack(p, target, wp, room.players, room.map, now);
            if (result.events.length > 0) {
              io.to(room.code).emit('attack-effects', {
                attackerId: p.id,
                targetId: target.id,
                weaponId: wp.id,
                damage: result.damage,
                events: result.events,
                cells: [...cells],
              });
            }
            // 检查击杀
            for (const evt of result.events) {
              if (evt.type === 'death') {
                const victim = room.players.find(pl => pl.id === evt.target);
                const killer = evt.killer ? room.players.find(pl => pl.id === evt.killer) : null;
                if (victim) victim.deaths++;
                if (killer) killer.kills++;
                io.to(room.code).emit('player-died', {
                  playerId: evt.target,
                  playerName: victim?.name || '',
                  killerId: evt.killer,
                  killerName: killer?.name || '',
                  weaponId: wp.id,
                });
              }
            }
          }

          if (targets.length > 0 || wp.aoe !== 'targeted') {
            // 攻击动画（即使没打到人也显示）
            io.to(room.code).emit('attack-effects', {
              attackerId: p.id,
              targetId: null,
              weaponId: wp.id,
              damage: 0,
              events: [],
              cells: [...cells],
            });
          }

          p.weaponCooldown = wp.cooldown;
          input.attack = false; // 单次攻击
        }
      }

      // 冷却递减
      if (p.weaponCooldown > 0) {
        p.weaponCooldown = Math.max(0, p.weaponCooldown - TICK_RATE);
      }
    }

    // 每秒效果 (每20 tick)
    if (tickCount % 20 === 0) {
      for (const p of room.players) {
        if (!p.alive) continue;
        const secEvents = applyPerSecondEffects(p, room.players);
        checkAdaptationDecay(p, now);
        for (const evt of secEvents) {
          if (evt.type === 'death') {
            io.to(room.code).emit('player-died', {
              playerId: evt.target,
              playerName: room.players.find(pl => pl.id === evt.target)?.name || '',
              killerId: evt.killer,
              cause: 'poison',
            });
          }
        }
      }
    }

    // 广播游戏状态 (10Hz = 每2个tick)
    if (tickCount % 2 === 0) {
      const alivePlayers = room.players.filter(p => p.alive);
      io.to(room.code).emit('game-tick', {
        players: alivePlayers.map(p => ({
          id: p.id,
          name: p.name,
          x: p.x, y: p.y,
          hp: p.hp, maxHp: p.maxHp,
          facingAngle: p.facingAngle,
          weaponId: p.weapon?.id,
          weaponCooldown: p.weaponCooldown,
          poisonTicks: p.poisonTicks,
          speed: p.speed,
        })),
        timeLeft: Math.max(0, ROUND_DURATION - elapsed),
        aliveCount: alivePlayers.length,
      });
    }

    // 检查回合结束
    const aliveCount = room.players.filter(p => p.alive).length;
    if (aliveCount <= 1 || elapsed >= ROUND_DURATION) {
      endRound(room, io);
    }
  }, TICK_RATE);
}

function endRound(room, io) {
  clearInterval(room.loopTimer);
  room.loopTimer = null;
  room.phase = 'round_end';

  const alivePlayers = room.players.filter(p => p.alive);
  let winner = null;

  if (alivePlayers.length === 1) {
    winner = alivePlayers[0];
  } else if (alivePlayers.length > 1) {
    // 超时：最高HP获胜
    alivePlayers.sort((a, b) => b.hp - a.hp);
    winner = alivePlayers[0];
  }
  // 0人存活：无胜者

  if (winner) {
    winner.roundWins = (winner.roundWins || 0) + 1;
  }

  room.scores = {};
  for (const p of room.players) {
    room.scores[p.id] = (room.scores[p.id] || 0) + p.roundWins;
  }

  io.to(room.code).emit('round-result', {
    round: room.currentRound,
    winner: winner ? { id: winner.id, name: winner.name } : null,
    standings: room.players
      .sort((a, b) => (b.roundWins || 0) - (a.roundWins || 0))
      .map(p => ({
        id: p.id, name: p.name,
        roundWins: p.roundWins || 0,
        kills: p.kills, deaths: p.deaths,
        weapon: p.weapon, equipment: p.equipment,
      })),
    players: room.players.map(getPublicPlayer),
  });

  // 检查游戏是否结束
  if (room.currentRound >= room.config.totalRounds) {
    endGame(room, io);
  } else {
    // 5秒后下一轮
    setTimeout(() => {
      if (room.phase === 'round_end') {
        startCardPick(room, io);
      }
    }, 5000);
  }
}

function endGame(room, io) {
  room.phase = 'finished';
  clearInterval(room.loopTimer);
  room.loopTimer = null;

  // 按回合胜场排序
  const standings = room.players
    .sort((a, b) => (b.roundWins || 0) - (a.roundWins || 0))
    .map((p, i) => ({
      rank: i + 1,
      id: p.id,
      name: p.name,
      roundWins: p.roundWins || 0,
      kills: p.kills,
      deaths: p.deaths,
    }));

  const winner = standings[0];

  io.to(room.code).emit('game-over', {
    winner: winner ? { id: winner.id, name: winner.name } : null,
    standings,
  });
}

function resetRoom(room) {
  room.phase = 'waiting';
  room.currentRound = 0;
  room.map = null;
  room.mapSeed = 0;
  clearInterval(room.loopTimer);
  room.loopTimer = null;
  clearTimeout(room.cardPickTimer);
  room.scores = {};
  for (const p of room.players) {
    p.ready = false;
    p.alive = true;
    p.hp = 100; p.maxHp = 100;
    p.weapon = null; p.equipment = null; p.passives = [];
    p.weaponCooldown = 0;
    p.kills = 0; p.deaths = 0; p.roundWins = 0;
    p.drawnCards = []; p.deck = [];
    p.poisonTicks = 0; p.poisonDamage = 0;
    if (p._disconnectTimer) { clearTimeout(p._disconnectTimer); p._disconnectTimer = null; }
  }
}

module.exports = {
  genToken, createPlayer, getPublicPlayer,
  startPregame, startCardPick, processCardPick,
  endRound, endGame, resetRoom,
  revealCardsAndStartRound,
};
