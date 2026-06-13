// ==================== 主客户端入口 ====================

const socket = io();

const Game = {
  roomCode: null,
  myToken: null,
  isHost: false,
  phase: 'lobby',        // lobby | waiting | cardpick | playing | round_end | finished
  round: 0,
  config: {},
  mapSeed: 0,
  players: [],
  myLoadout: null,       // { weapon, equipment, passives }
  localPlayerId: null,
  tickInterval: null,
  renderLoopId: null,
  map: null,

  init() {
    this.localPlayerId = socket.id;
    Renderer.init('game-canvas', 'minimap-canvas');
    Input.init(Renderer.canvas);

    // 默认昵称
    const savedName = localStorage.getItem('battle-name');
    if (savedName) document.getElementById('name-input').value = savedName;
    if (!document.getElementById('name-input').value) {
      const names = ['剑圣','暗影','风暴','冰霜','烈焰','幽灵','雷霆','铁壁'];
      document.getElementById('name-input').value = names[Math.floor(Math.random() * names.length)];
    }

    // 展示主机IP
    document.getElementById('host-ip').textContent = window.location.hostname || 'localhost';

    this._bindUIEvents();
    this._bindSocketEvents();
    UI.showLobby();
    UI.updateConnectionStatus(true);
  },

  // ========== UI事件 ==========
  _bindUIEvents() {
    document.getElementById('create-room-btn').addEventListener('click', () => {
      const name = document.getElementById('name-input').value.trim() || '玩家1';
      const rounds = parseInt(document.getElementById('rounds-select').value) || 3;
      localStorage.setItem('battle-name', name);
      socket.emit('create-room', { name, totalRounds: rounds });
      document.getElementById('create-room-btn').disabled = true;
      document.getElementById('join-room-btn').disabled = true;
    });

    document.getElementById('join-room-btn').addEventListener('click', () => {
      const code = document.getElementById('room-code-input').value.trim();
      if (!code || code.length !== 4 || isNaN(code)) {
        UI.showError('请输入4位房间号');
        return;
      }
      const name = document.getElementById('name-input').value.trim() || '玩家2';
      localStorage.setItem('battle-name', name);
      const savedToken = localStorage.getItem('battle-token-' + code);
      socket.emit('join-room', { code, name, token: savedToken || undefined });
      document.getElementById('join-room-btn').disabled = true;
      document.getElementById('create-room-btn').disabled = true;
    });

    document.getElementById('ready-btn').addEventListener('click', () => {
      const me = this.players.find(p => p.id === socket.id);
      if (!me) return;
      socket.emit('player-ready', { ready: !me.ready });
    });

    document.getElementById('start-force-btn').addEventListener('click', () => {
      socket.emit('start-game');
    });

    document.getElementById('restart-btn').addEventListener('click', () => {
      socket.emit('restart-game');
      UI.hideGameOver();
      UI.showWaiting();
    });

    // 卡片确认回调
    UI.onCardConfirm = (cardIds) => {
      socket.emit('card-pick', { cardIds });
    };
  },

  // ========== Socket事件 ==========
  _bindSocketEvents() {
    socket.on('connect', () => {
      this.localPlayerId = socket.id;
      UI.updateConnectionStatus(true);
    });

    socket.on('disconnect', () => {
      UI.updateConnectionStatus(false);
    });

    socket.on('room-created', (data) => {
      this.roomCode = data.code;
      this.myToken = data.token;
      this.isHost = true;
      this.players = data.players;
      this.config = data.config;
      UI.roomCode = data.code;
      UI.myToken = data.token;
      UI.isHost = true;
      UI.updateConfig(data.config);
      UI.updateWaitingPlayers(data.players);
      UI.showWaiting();
      this._saveToken();
    });

    socket.on('room-joined', (data) => {
      this.roomCode = data.code;
      this.myToken = data.token;
      this.isHost = false;
      this.players = data.players;
      this.config = data.config;
      UI.roomCode = data.code;
      UI.myToken = data.token;
      UI.isHost = false;
      UI.updateConfig(data.config);
      UI.updateWaitingPlayers(data.players);
      UI.showWaiting();
      this._saveToken();
    });

    socket.on('reconnected', (data) => {
      this.roomCode = data.code;
      this.myToken = data.token;
      this.players = data.gameState.players;
      this.phase = data.gameState.phase;
      this.config = data.gameState.config;
      this.round = data.gameState.currentRound;
      this.mapSeed = data.gameState.mapSeed;
      UI.roomCode = data.code;
      UI.myToken = data.token;
      this._saveToken();

      if (this.mapSeed) {
        this.map = generateClientMap(this.mapSeed);
        Renderer.setMap(this.map, this.mapSeed);
      }

      if (this.phase === 'waiting') {
        UI.updateWaitingPlayers(this.players);
        UI.showWaiting();
      } else if (this.phase === 'cardpick') {
        UI.showGame();
        // 如果还没选牌，立刻显示选牌界面（不用等 round-start）
        const drawnCards = data.gameState.drawnCards;
        if (drawnCards && drawnCards.length > 0) {
          UI.showCardPick(drawnCards, this.round === 1);
        }
      } else if (this.phase === 'playing') {
        UI.showGame();
        this._startInputLoop();
        this._startRenderLoop();
      } else if (this.phase === 'round_end') {
        UI.showGame();
      }
      UI.updateConnectionStatus(true);
    });

    socket.on('player-joined', (data) => {
      this.players = data.players;
      UI.updateWaitingPlayers(data.players);
    });

    socket.on('player-left', (data) => {
      this.players = data.players;
      UI.updateWaitingPlayers(data.players);
    });

    socket.on('player-online-change', (data) => {
      this.players = data.players;
      UI.updateWaitingPlayers(data.players);
      Renderer.setPlayers(this.players, socket.id);
    });

    socket.on('players-updated', (data) => {
      this.players = data.players;
      UI.updateWaitingPlayers(data.players);
    });

    socket.on('config-changed', (data) => {
      this.config = data.config;
      UI.updateConfig(data.config);
    });

    socket.on('game-started', (data) => {
      this.mapSeed = data.mapSeed;
      this.config = data.config;
      this.phase = 'cardpick';
      this.map = generateClientMap(data.mapSeed);
      Renderer.setMap(this.map, this.mapSeed);
      UI.showGame();
    });

    socket.on('round-start', (data) => {
      this.round = data.round;
      this.phase = 'cardpick';
      this.players = data.players;

      // 更新自己的loadout
      const me = data.players.find(p => p.id === socket.id);
      if (me) this.myLoadout = { weapon: me.weapon, equipment: me.equipment, passives: me.passives };

      UI.showCardPick(data.drawnCards, data.isFirstRound);
    });

    socket.on('player-pick-status', (data) => {
      // 选牌进度（可选显示）
    });

    socket.on('cards-revealed', (data) => {
      // 更新自己的loadout
      const me = data.players.find(p => p.id === socket.id);
      if (me) this.myLoadout = { weapon: me.weapon, equipment: me.equipment, passives: me.passives };

      UI.showCardsReveal(data.players);
    });

    socket.on('round-begin', (data) => {
      this.round = data.round;
      this.phase = 'playing';
      // 更新玩家位置（新玩家也加入列表，防止重连等场景漏显示）
      for (const pd of data.players) {
        let p = this.players.find(pl => pl.id === pd.id);
        if (p) {
          p.x = pd.x; p.y = pd.y; p.facingAngle = pd.facingAngle;
          p.alive = true;
          if (pd.name) p.name = pd.name;
        } else {
          this.players.push({
            id: pd.id, name: pd.name || '', x: pd.x, y: pd.y,
            facingAngle: pd.facingAngle, alive: true,
            hp: 100, maxHp: 100,
          });
        }
      }
      UI.showGame();
      UI.hideRoundResult();
      this._startInputLoop();
      this._startRenderLoop();
    });

    socket.on('game-tick', (data) => {
      // 10Hz 状态更新
      for (const pd of data.players) {
        let p = this.players.find(pl => pl.id === pd.id);
        if (!p) {
          p = { id: pd.id, name: pd.name || '', x: pd.x, y: pd.y };
          this.players.push(p);
        }
        // 平滑更新
        p.name = pd.name || p.name || '';
        p.x += (pd.x - p.x) * 0.3;
        p.y += (pd.y - p.y) * 0.3;
        p.hp = pd.hp;
        p.maxHp = pd.maxHp;
        p.facingAngle = pd.facingAngle;
        p.weaponId = pd.weaponId;
        p.weaponCooldown = pd.weaponCooldown;
        p.poisonTicks = pd.poisonTicks;
        p.speed = pd.speed;
      }

      UI.updateHUD(this.round, data.timeLeft, data.aliveCount, data.players);
    });

    socket.on('attack-effects', (data) => {
      // 显示攻击特效
      if (data.cells && data.cells.length > 0) {
        const cellSet = new Set(data.cells);
        Renderer.addEffect(cellSet, 'rgba(255,200,0,1)', 200);
      }
      // 如果有伤害事件
      for (const evt of (data.events || [])) {
        if (evt.type === 'crit') {
          // 暴击特效可以在攻击者位置显示
        }
      }
    });

    socket.on('player-died', (data) => {
      UI.addKillMessage(data.killerName, data.playerName, data.weaponId, data.cause);
    });

    socket.on('round-result', (data) => {
      this.phase = 'round_end';
      this._stopLoops();
      UI.showRoundResult(data);
      setTimeout(() => UI.hideRoundResult(), 4500);
    });

    socket.on('game-over', (data) => {
      this.phase = 'finished';
      this._stopLoops();
      UI.hideRoundResult();
      UI.showGameOver(data);
    });

    socket.on('game-reset', (data) => {
      this.phase = 'waiting';
      this._stopLoops();
      this.players = data.players;
      this.config = data.config;
      this.map = null;
      this.myLoadout = null;
      Renderer.map = null;
      UI.updateWaitingPlayers(data.players);
      UI.updateConfig(data.config);
      UI.showWaiting();
      UI.hideGameOver();
      UI.hideRoundResult();
    });

    socket.on('room-closed', (data) => {
      this._stopLoops();
      UI.showError(data.reason);
      this._resetToLobby();
    });

    socket.on('spectator-joined', (data) => {
      this.roomCode = data.code;
      this.players = data.players;
      this.phase = data.phase;
      this.config = data.config;
      this.round = data.currentRound;
      this.mapSeed = data.mapSeed;
      if (this.mapSeed) {
        this.map = generateClientMap(this.mapSeed);
        Renderer.setMap(this.map, this.mapSeed);
      }
      UI.showGame();
      this._startRenderLoop();
    });

    socket.on('error', (data) => {
      UI.showError(data.message);
      document.getElementById('create-room-btn').disabled = false;
      document.getElementById('join-room-btn').disabled = false;
    });
  },

  // ========== 循环 ==========
  _startInputLoop() {
    clearInterval(this.tickInterval);
    this.tickInterval = setInterval(() => {
      if (this.phase !== 'playing') return;
      const input = Input.getInputPacket(Renderer.canvas, Renderer.cameraX, Renderer.cameraY);
      socket.emit('player-input', input);
    }, 50); // 20Hz
  },

  _startRenderLoop() {
    if (this.renderLoopId) cancelAnimationFrame(this.renderLoopId);
    const loop = () => {
      const me = this.players.find(p => p.id === socket.id);
      if (me) Renderer.updateCamera(me);
      Renderer.setPlayers(this.players.filter(p => p.alive !== false), socket.id);
      Renderer.render();
      this.renderLoopId = requestAnimationFrame(loop);
    };
    loop();
  },

  _stopLoops() {
    clearInterval(this.tickInterval);
    this.tickInterval = null;
    if (this.renderLoopId) {
      cancelAnimationFrame(this.renderLoopId);
      this.renderLoopId = null;
    }
  },

  // ========== 重置 ==========
  _resetToLobby() {
    this._stopLoops();
    this.roomCode = null;
    this.myToken = null;
    this.isHost = false;
    this.phase = 'lobby';
    this.round = 0;
    this.players = [];
    this.map = null;
    this.myLoadout = null;
    Renderer.map = null;
    UI.showLobby();
    document.getElementById('create-room-btn').disabled = false;
    document.getElementById('join-room-btn').disabled = false;
  },

  _saveToken() {
    localStorage.setItem('battle-name', document.getElementById('name-input').value);
    if (this.roomCode && this.myToken) {
      localStorage.setItem('battle-token-' + this.roomCode, this.myToken);
    }
  },
};

// 启动
Game.init();
