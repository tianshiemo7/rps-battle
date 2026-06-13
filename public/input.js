// ==================== 输入管理 ====================

const Input = {
  keys: {},                           // 当前按下的键
  mouseX: 0, mouseY: 0,              // 鼠标在canvas上的位置
  mouseDown: false,                  // 鼠标是否按下
  attackQueued: false,               // 是否有未发送的攻击

  init(canvas) {
    window.addEventListener('keydown', (e) => {
      this.keys[e.key] = true;
      // J键攻击
      if (e.key === 'j' || e.key === 'J') {
        this.attackQueued = true;
      }
      // 防止WASD/J滚动页面
      if (['w','a','s','d','W','A','S','D','j','J','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) {
        e.preventDefault();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys[e.key] = false;
    });

    canvas.addEventListener('mousemove', (e) => {
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
    });

    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) { // 左键
        this.mouseDown = true;
        this.attackQueued = true;
      }
    });

    canvas.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this.mouseDown = false;
      }
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  },

  // 获取移动方向向量
  getMoveDir() {
    let dx = 0, dy = 0;
    if (this.keys['w'] || this.keys['W'] || this.keys['ArrowUp']) dy -= 1;
    if (this.keys['s'] || this.keys['S'] || this.keys['ArrowDown']) dy += 1;
    if (this.keys['a'] || this.keys['A'] || this.keys['ArrowLeft']) dx -= 1;
    if (this.keys['d'] || this.keys['D'] || this.keys['ArrowRight']) dx += 1;
    const len = Math.hypot(dx, dy);
    if (len > 0) { dx /= len; dy /= len; }
    return { dx, dy };
  },

  // 获取鼠标相对于canvas中心的角度
  getMouseAngle(canvas, cameraX, cameraY) {
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return Math.atan2(this.mouseY - cy, this.mouseX - cx);
  },

  // 生成输入数据包
  getInputPacket(canvas, cameraX, cameraY) {
    const { dx, dy } = this.getMoveDir();
    const angle = this.getMouseAngle(canvas, cameraX, cameraY);
    const attack = this.attackQueued;
    this.attackQueued = false; // 攻击只发一次
    return {
      keys: { w: dy < 0 ? 1 : 0, s: dy > 0 ? 1 : 0, a: dx < 0 ? 1 : 0, d: dx > 0 ? 1 : 0 },
      mouseAngle: angle,
      attack: attack,
    };
  },
};
