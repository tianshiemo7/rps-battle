// ==================== 2D PVP 对战游戏 服务器 ====================
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const os = require('os');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static('public'));
app.use(express.json());

const {
  createPlayer, getPublicPlayer,
  startPregame, startCardPick, processCardPick,
  endRound, endGame, resetRoom,
  revealCardsAndStartRound,
} = require('./game/gameloop');

// ==================== 房间系统 ====================
const rooms = new Map();

function genCode() {
  let c;
  do { c = String(Math.floor(1000 + Math.random() * 9000)); } while (rooms.has(c));
  return c;
}

function findRoomBySocket(socketId) {
  for (const [, room] of rooms) {
    if (room.players.some(p => p.id === socketId)) return room;
  }
  return null;
}

function findRoomAndPlayer(socketId) {
  for (const [, room] of rooms) {
    const p = room.players.find(p => p.id === socketId);
    if (p) return { room, player: p };
  }
  return null;
}

// ==================== Socket.IO ====================
io.on('connection', (socket) => {
  console.log(`连接: ${socket.id}`);

  // 创建房间
  socket.on('create-room', ({ name, totalRounds }) => {
    const safeName = String(name || '玩家1').slice(0, 8).replace(/[<>&"']/g, '');
    const rounds = Math.max(1, Math.min(9, totalRounds || 3));
    const room = {
      code: genCode(),
      phase: 'waiting',
      players: [],
      hostId: socket.id,
      maxPlayers: 6,
      createdAt: Date.now(),
      config: {
        totalRounds: rounds,
        roundDuration: 60,
        mapSeed: 0,
      },
      map: null,
      currentRound: 0,
      roundStartTime: 0,
      loopTimer: null,
      cardPickTimer: null,
      scores: {},
      inputQueue: {},
      pickedPlayers: new Set(),
      cardsRevealed: false,
    };
    const player = createPlayer(socket.id, safeName, true);
    room.players.push(player);
    socket.join(room.code);
    rooms.set(room.code, room);

    console.log(`房间 ${room.code} 创建，房主: ${safeName}, ${rounds}轮`);
    socket.emit('room-created', {
      code: room.code,
      token: player.token,
      players: room.players.map(getPublicPlayer),
      config: room.config,
    });
  });

  // 加入房间
  socket.on('join-room', ({ code, name, token }) => {
    // 输入验证
    if (!/^\d{4}$/.test(String(code || ''))) {
      socket.emit('error', { message: '房间号格式错误（4位数字）' });
      return;
    }
    const safeName = String(name || '').slice(0, 8).replace(/[<>&"']/g, '');
    const room = rooms.get(code);
    if (!room) {
      socket.emit('error', { message: '房间不存在' });
      return;
    }

    // Token 重连
    if (token) {
      const rp = room.players.find(p => p.token === token);
      if (rp) {
        rp.id = socket.id;
        rp.isOnline = true;
        if (rp._disconnectTimer) { clearTimeout(rp._disconnectTimer); rp._disconnectTimer = null; }
        if (safeName) rp.name = safeName;
        socket.join(code);

        const gameState = {
          players: room.players.map(p => getPublicPlayer(p, p.id === rp.id)),
          phase: room.phase,
          config: room.config,
          currentRound: room.currentRound,
          scores: room.scores,
          mapSeed: room.mapSeed,
          drawnCards: rp.drawnCards ? [...rp.drawnCards] : [],
        };

        socket.emit('reconnected', {
          token: rp.token,
          code,
          gameState,
        });

        // 如果在选牌阶段，重发选牌数据
        if (room.phase === 'cardpick' && rp.drawnCards && rp.drawnCards.length > 0) {
          socket.emit('round-start', {
            round: room.currentRound,
            drawnCards: [...rp.drawnCards],
            isFirstRound: room.currentRound === 1,
            players: room.players.map(getPublicPlayer),
            scores: { ...room.scores },
          });
        }

        io.to(code).emit('player-online-change', {
          players: room.players.map(getPublicPlayer),
        });
        console.log(`${rp.name} 重连房间 ${code}`);
        return;
      }
    }

    // 观战：游戏已开始
    if (room.phase !== 'waiting') {
      socket.join(code);
      socket.emit('spectator-joined', {
        code,
        players: room.players.map(getPublicPlayer),
        phase: room.phase,
        config: room.config,
        currentRound: room.currentRound,
        mapSeed: room.mapSeed,
      });
      console.log(`${safeName || '观众'} 观战房间 ${code}`);
      return;
    }

    // 房间已满
    if (room.players.length >= room.maxPlayers) {
      socket.emit('error', { message: `房间已满（${room.maxPlayers}人）` });
      return;
    }

    const player = createPlayer(socket.id, safeName || '玩家' + (room.players.length + 1), false);
    room.players.push(player);
    socket.join(code);

    socket.emit('room-joined', {
      code,
      token: player.token,
      players: room.players.map(getPublicPlayer),
      config: room.config,
    });
    socket.to(code).emit('player-joined', {
      players: room.players.map(getPublicPlayer),
    });
    console.log(`${player.name} 加入房间 ${code}`);
  });

  // 修改配置
  socket.on('set-config', ({ totalRounds }) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;
    if (socket.id !== room.hostId) {
      socket.emit('error', { message: '只有房主可以修改设置' });
      return;
    }
    if (room.phase !== 'waiting') {
      socket.emit('error', { message: '游戏已开始，无法修改' });
      return;
    }
    room.config.totalRounds = Math.max(1, Math.min(9, totalRounds || 3));
    io.to(room.code).emit('config-changed', { config: room.config });
  });

  // 准备
  socket.on('player-ready', ({ ready }) => {
    const result = findRoomAndPlayer(socket.id);
    if (!result) return;
    const { room, player } = result;
    if (room.phase !== 'waiting') return;

    player.ready = !!ready;
    io.to(room.code).emit('players-updated', {
      players: room.players.map(getPublicPlayer),
    });

    // 检查全员准备
    if (room.players.length >= 2 && room.players.every(p => p.ready)) {
      startPregame(room, io);
    }
  });

  // 房主强制开始
  socket.on('start-game', () => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;
    if (socket.id !== room.hostId) {
      socket.emit('error', { message: '只有房主可以开始游戏' });
      return;
    }
    if (room.phase !== 'waiting') return;
    if (room.players.length < 2) {
      socket.emit('error', { message: '至少需要2名玩家' });
      return;
    }
    startPregame(room, io);
  });

  // 选牌
  socket.on('card-pick', ({ cardIds }) => {
    if (!Array.isArray(cardIds) || cardIds.length !== 3) {
      socket.emit('error', { message: '必须选择3张牌' });
      return;
    }
    const result = findRoomAndPlayer(socket.id);
    if (!result) return;
    const { room, player } = result;
    if (room.phase !== 'cardpick') {
      socket.emit('error', { message: '当前不在选牌阶段' });
      return;
    }
    processCardPick(room, player, cardIds, io);
  });

  // 玩家输入
  socket.on('player-input', (input) => {
    const result = findRoomAndPlayer(socket.id);
    if (!result) return;
    const { room, player } = result;
    if (room.phase !== 'playing' || !player.alive) return;
    room.inputQueue[player.id] = {
      keys: input.keys || {},
      mouseAngle: input.mouseAngle,
      attack: !!input.attack,
    };
  });

  // 重新开始
  socket.on('restart-game', () => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;
    if (socket.id !== room.hostId) {
      socket.emit('error', { message: '只有房主可以重开' });
      return;
    }
    resetRoom(room);
    io.to(room.code).emit('game-reset', {
      players: room.players.map(getPublicPlayer),
      config: room.config,
    });
  });

  // 断开
  socket.on('disconnect', () => {
    const result = findRoomAndPlayer(socket.id);
    if (!result) return;
    const { room, player } = result;

    if (room.phase === 'waiting') {
      const idx = room.players.indexOf(player);
      room.players.splice(idx, 1);
      if (room.players.length === 0) {
        rooms.delete(room.code);
        console.log(`房间 ${room.code} 已删除（无人）`);
      } else {
        if (room.hostId === player.id) {
          room.hostId = room.players[0].id;
          room.players[0].isHost = true;
        }
        io.to(room.code).emit('player-left', {
          players: room.players.map(getPublicPlayer),
        });
      }
    } else {
      player.isOnline = false;
      io.to(room.code).emit('player-online-change', {
        players: room.players.map(getPublicPlayer),
      });

      // 30秒后如果仍离线则移除（追踪定时器以便后续取消）
      const pid = player.id;
      if (player._disconnectTimer) clearTimeout(player._disconnectTimer);
      player._disconnectTimer = setTimeout(() => {
        const r = rooms.get(room.code);
        if (!r) return;
        const p = r.players.find(pl => pl.id === pid);
        if (p && !p.isOnline) {
          if (r.phase === 'playing') {
            p.alive = false;
            p.deaths++;
            io.to(r.code).emit('player-died', {
              playerId: p.id,
              playerName: p.name,
              killerId: null,
              cause: 'disconnect',
            });
            // 检查回合是否结束
            const aliveCount = r.players.filter(pl => pl.alive).length;
            if (aliveCount <= 1) {
              endRound(r, io);
            }
          } else if (r.phase === 'cardpick') {
            // 真正移除该玩家
            const idx = r.players.indexOf(p);
            if (idx >= 0) r.players.splice(idx, 1);
            // 清除该玩家的选牌状态
            r.pickedPlayers.delete(pid);
            if (r.phase === 'cardpick') {
              const alivePlayers = r.players.filter(pl => pl.alive);
              if (alivePlayers.length > 0 && alivePlayers.every(pl => r.pickedPlayers.has(pl.id))) {
                revealCardsAndStartRound(r, io);
              }
            }
            io.to(r.code).emit('player-left', {
              players: r.players.map(getPublicPlayer),
            });
          }
        }
      }, 30000);
    }
  });
});

// ==================== 管理后台 ====================
app.get('/admin', (req, res) => {
  res.sendFile(__dirname + '/public/admin.html');
});

app.get('/api/rooms', (req, res) => {
  const list = [];
  for (const [code, room] of rooms) {
    list.push({
      code,
      phase: room.phase,
      playerCount: room.players.length,
      players: room.players.map(p => ({
        name: p.name,
        isOnline: p.isOnline !== false,
        alive: p.alive,
        roundWins: p.roundWins || 0,
        kills: p.kills || 0,
      })),
      totalRounds: room.config.totalRounds,
      currentRound: room.currentRound,
      createdAt: room.createdAt,
    });
  }
  res.json(list);
});

app.post('/api/rooms/:code/close', (req, res) => {
  const room = rooms.get(req.params.code);
  if (!room) {
    res.status(404).json({ error: '房间不存在' });
    return;
  }
  io.to(room.code).emit('room-closed', { reason: '房间被管理员关闭' });
  rooms.delete(req.params.code);
  clearInterval(room.loopTimer);
  clearTimeout(room.cardPickTimer);
  res.json({ success: true });
});

// ==================== 启动 ====================
const PORT = 3000;
const ROOM_MAX_AGE = 30 * 60 * 1000; // 30分钟无活动自动清理

function getLocalIPs() {
  const ifaces = os.networkInterfaces();
  const all = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const iface of addrs) {
      if (iface.family === 'IPv4' && !iface.internal) {
        all.push({ name, ip: iface.address });
      }
    }
  }
  return all;
}

function getBestLocalIP() {
  const ips = getLocalIPs();
  function priority({ name, ip }) {
    let score = 0;
    if (/WLAN|Wi-?Fi|无线|以太|Ethernet/i.test(name)) score += 100;
    if (/VMware|Virtual|Hyper-V|vEthernet|Radmin|VPN|Loopback/i.test(name)) score -= 100;
    if (/^192\.168\./.test(ip)) score += 50;
    else if (/^10\./.test(ip)) score += 40;
    else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score += 30;
    else score -= 50;
    return score;
  }
  const sorted = ips.filter(({ ip }) => {
    return /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  }).sort((a, b) => priority(b) - priority(a));
  return sorted.length > 0 ? sorted[0].ip : 'localhost';
}

server.listen(PORT, '0.0.0.0', () => {
  const bestIP = getBestLocalIP();
  console.log('🎮 2D PVP对战游戏服务器已启动:');
  console.log(`  局域网地址: http://${bestIP}:${PORT}`);
  console.log(`  管理后台:   http://localhost:${PORT}/admin`);
  console.log(`  支持2-6人，${20}Hz tick rate`);

  // 定期清理过期房间（防止内存泄漏）
  setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      if (room.phase === 'waiting' && now - room.createdAt > ROOM_MAX_AGE) {
        io.to(code).emit('room-closed', { reason: '房间超时关闭' });
        clearInterval(room.loopTimer);
        clearTimeout(room.cardPickTimer);
        rooms.delete(code);
        console.log(`房间 ${code} 已清理（超时）`);
      }
    }
  }, 5 * 60 * 1000); // 每5分钟
});
