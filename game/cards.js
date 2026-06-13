// ==================== 卡牌系统 ====================
const {
  WEAPONS, EQUIPMENT, PASSIVES,
  getWeaponIds, getPassiveIds, getCardType, getCardDef,
} = require('./constants');

// Fisher-Yates shuffle (in-place)
function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// 为每个玩家初始化牌堆
function initDeck(rng, totalRounds) {
  const copiesPerCard = totalRounds + 1;
  const deck = [];
  const weaponIds = getWeaponIds();
  const passiveIds = getPassiveIds();
  const equipIds = ['heavyArmor', 'strawSandals', 'vineArmor'];

  // 武器: 每类 copiesPerCard 张
  for (const id of weaponIds) {
    for (let i = 0; i < copiesPerCard; i++) deck.push(id);
  }
  // 装备: 每类 copiesPerCard 张
  for (const id of equipIds) {
    for (let i = 0; i < copiesPerCard; i++) deck.push(id);
  }
  // 被动: 每类 copiesPerCard 张
  for (const id of passiveIds) {
    for (let i = 0; i < copiesPerCard; i++) deck.push(id);
  }

  return shuffle(deck, rng);
}

// 抽5张牌，round 1 保证有且仅有1张武器
function drawCards(deck, isFirstRound) {
  if (deck.length < 5) {
    return { drawn: deck.splice(0, deck.length), remaining: deck };
  }
  const drawn = deck.splice(0, 5);

  if (isFirstRound) {
    const weaponIndicesInDrawn = [];
    for (let i = 0; i < drawn.length; i++) {
      if (getCardType(drawn[i]) === 'weapon') weaponIndicesInDrawn.push(i);
    }

    if (weaponIndicesInDrawn.length === 0) {
      // 没有武器 → 从牌堆找1张武器，替换最后1张非武器
      const wIdx = deck.findIndex(id => getCardType(id) === 'weapon');
      if (wIdx >= 0) {
        for (let i = 4; i >= 0; i--) {
          if (getCardType(drawn[i]) !== 'weapon') {
            [drawn[i], deck[wIdx]] = [deck[wIdx], drawn[i]];
            break;
          }
        }
      }
    } else if (weaponIndicesInDrawn.length > 1) {
      // 多于1把武器 → 保留第一把，其余替换为牌堆中的非武器
      for (let k = 1; k < weaponIndicesInDrawn.length; k++) {
        const idx = weaponIndicesInDrawn[k];
        const nonWepIdx = deck.findIndex(id => getCardType(id) !== 'weapon');
        if (nonWepIdx >= 0) {
          [drawn[idx], deck[nonWepIdx]] = [deck[nonWepIdx], drawn[idx]];
        }
      }
    }
  }

  return { drawn, remaining: deck };
}

// 应用选中的卡牌到玩家
function applyCards(player, selectedIds) {
  for (const cardId of selectedIds) {
    const cardType = getCardType(cardId);
    const cardDef = getCardDef(cardId);
    if (!cardDef) continue;

    if (cardType === 'weapon') {
      if (!player.weapon) {
        player.weapon = { id: cardId, level: 1 };
      } else if (player.weapon.id === cardId) {
        player.weapon.level++;
      } else {
        // 替换旧武器
        player.weapon = { id: cardId, level: 1 };
      }
    } else if (cardType === 'equipment') {
      if (!player.equipment) {
        player.equipment = { id: cardId, level: 1 };
      } else if (player.equipment.id === cardId) {
        player.equipment.level++;
      } else {
        player.equipment = { id: cardId, level: 1 };
      }
    } else if (cardType === 'passive') {
      const existing = player.passives.find(p => p.id === cardId);
      const maxStacks = cardDef.maxStacks || 999;
      if (existing) {
        if (existing.stacks < maxStacks) {
          existing.stacks++;
        }
      } else {
        player.passives.push({ id: cardId, stacks: 1 });
      }
    }
  }

  // 回收未选中的牌到牌堆
  // (调用方负责处理)
}

// 重新计算玩家属性（基于装备+被动）
function recalcPlayerStats(player) {
  const BASE_HP = 100;
  const BASE_SPEED = 100;
  let hp = BASE_HP;
  let speed = BASE_SPEED;
  let block = 0;

  // 装备属性
  if (player.equipment) {
    const eq = EQUIPMENT[player.equipment.id];
    if (eq) {
      block += (eq.block || 0);
      speed += (eq.speed || 0);
    }
  }

  // 被动属性
  for (const p of player.passives) {
    switch (p.id) {
      case 'growth': hp += 20 * p.stacks; break;
      case 'sprint': speed += 200 * p.stacks; break;
      case 'steadfast': block += 10 * p.stacks; break;
    }
  }

  player.maxHp = hp;
  player.hp = Math.min(player.hp, hp);
  player.speed = Math.max(10, speed); // 最低速度
  player.block = block;
}

// 获取武器当前属性（含等级和被动加成）
function getWeaponStats(player) {
  if (!player.weapon) return null;
  const w = WEAPONS[player.weapon.id];
  if (!w) return null;

  let range = w.range + (player.weapon.level - 1) * (w.upgradeRange || 0);
  let damage = w.damage + (player.weapon.level - 1) * (w.upgradeDmg || 0);
  let cooldown = w.cooldown;

  // 精准被动：增加射程
  const precisionP = player.passives.find(p => p.id === 'precision');
  if (precisionP) range += 2 * precisionP.stacks;

  // 迅捷被动：减少冷却
  const swiftP = player.passives.find(p => p.id === 'swift');
  if (swiftP) cooldown = Math.floor(cooldown * Math.max(0.1, 1 - 0.3 * swiftP.stacks));

  return {
    id: player.weapon.id,
    level: player.weapon.level,
    range,
    damage,
    cooldown,
    aoe: w.aoe,
    aoeSize: w.aoeSize,
    emoji: w.emoji,
    name: w.name,
  };
}

module.exports = {
  shuffle,
  initDeck,
  drawCards,
  applyCards,
  recalcPlayerStats,
  getWeaponStats,
};
