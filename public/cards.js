// ==================== 客户端卡牌数据 ====================

const CARD_DATA = {
  weapons: {
    knife: { id: 'knife', name: '刀', emoji: '🔪', range: 20, damage: 10, cooldown: 250, aoe: 'cone180', desc: '前方180°扇形群攻', upgradeDmg: 3, upgradeRange: 6 },
    spear: { id: 'spear', name: '长枪', emoji: '🗡️', range: 33, damage: 7, cooldown: 375, aoe: 'line', desc: '前方直线范围群攻(宽3格)', upgradeDmg: 2, upgradeRange: 7 },
    musket: { id: 'musket', name: '火枪', emoji: '🔫', range: 133, damage: 5, cooldown: 250, aoe: 'line', desc: '前方直线远程(宽3格)', upgradeDmg: 2, upgradeRange: 14 },
    bow: { id: 'bow', name: '弓箭', emoji: '🏹', range: 100, damage: 4, cooldown: 200, aoe: 'targeted', desc: '指向任意方向单体', upgradeDmg: 2, upgradeRange: 14 },
    hammer: { id: 'hammer', name: '锤子', emoji: '🔨', range: 13, damage: 15, cooldown: 450, aoe: 'self3x3', desc: '自身周围3×3范围', upgradeDmg: 4, upgradeRange: 0 },
  },
  equipment: {
    heavyArmor: { id: 'heavyArmor', name: '重甲', emoji: '🛡️', desc: '格挡+3，移速-20' },
    strawSandals: { id: 'strawSandals', name: '草鞋', emoji: '👟', desc: '移速+20' },
    vineArmor: { id: 'vineArmor', name: '藤甲', emoji: '🌿', desc: '格挡+1，攻击双方各+1伤害' },
  },
  passives: {
    combo: { id: 'combo', name: '连击', emoji: '⚔️', maxStacks: 5, desc: '攻击次数+1(每层)' },
    counter: { id: 'counter', name: '反击', emoji: '↩️', maxStacks: 1, desc: '被攻击时额外造成伤害' },
    fury: { id: 'fury', name: '愤怒', emoji: '😡', maxStacks: 1, desc: '无视护甲，受到伤害+3' },
    adaptation: { id: 'adaptation', name: '适应', emoji: '🔄', maxStacks: 5, desc: '同源每层减1伤，3s/换源消失' },
    sprint: { id: 'sprint', name: '冲刺', emoji: '💨', maxStacks: 1, desc: '速度+200，受到伤害+2' },
    growth: { id: 'growth', name: '成长', emoji: '📈', maxStacks: 999, desc: '血量+20(每层)' },
    vampire: { id: 'vampire', name: '吸血', emoji: '🩸', maxStacks: 5, desc: '造成伤害回复2HP(每层)' },
    thorns: { id: 'thorns', name: '荆棘', emoji: '🌵', maxStacks: 5, desc: '被攻击时攻击者受3伤害(每层)' },
    swift: { id: 'swift', name: '迅捷', emoji: '⚡', maxStacks: 3, desc: '冷却-30%(每层)' },
    precision: { id: 'precision', name: '精准', emoji: '🎯', maxStacks: 5, desc: '射程+2(每层)' },
    brutality: { id: 'brutality', name: '残暴', emoji: '💀', maxStacks: 5, desc: '+5伤害，受伤+2(每层)' },
    regeneration: { id: 'regeneration', name: '回复', emoji: '💚', maxStacks: 5, desc: '+3HP/秒(每层)' },
    critical: { id: 'critical', name: '暴击', emoji: '💥', maxStacks: 5, desc: '20%概率×2伤害(每层)' },
    poison: { id: 'poison', name: '毒刃', emoji: '☠️', maxStacks: 5, desc: '攻击附加3毒伤/秒×3秒(每层)' },
    dodge: { id: 'dodge', name: '闪避', emoji: '🌀', maxStacks: 5, desc: '15%概率完全回避(每层)' },
    steadfast: { id: 'steadfast', name: '磐石', emoji: '⛰️', maxStacks: 1, desc: '免疫减速，格挡+10' },
  },
};

function getCardInfo(cardId) {
  for (const category of ['weapons', 'equipment', 'passives']) {
    if (CARD_DATA[category][cardId]) {
      return { ...CARD_DATA[category][cardId], type: category.slice(0, -1) }; // 'weapon' | 'equipment' | 'passive'
    }
  }
  return null;
}

function getCardType(cardId) {
  if (CARD_DATA.weapons[cardId]) return 'weapon';
  if (CARD_DATA.equipment[cardId]) return 'equipment';
  if (CARD_DATA.passives[cardId]) return 'passive';
  return null;
}
