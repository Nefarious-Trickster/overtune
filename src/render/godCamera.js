// The god camera: orbit a point on the map, pan, rotate, tilt and zoom toward
// the cursor. Keyboard and mouse only.
import * as THREE from 'three';

const PAN_KEYS = {
  KeyW: [0, -1], ArrowUp: [0, -1],
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};

export class GodCamera {
  /**
   * @param {THREE.PerspectiveCamera} camera
   * @param {HTMLElement} el element receiving mouse input
   * @param {import('../sim/world.js').World} world
   */
  constructor(camera, el, world) {
    this.camera = camera;
    this.el = el;
    this.world = world;
    this.keys = new Set();
    this.enabled = true;
    this.minDist = 10;
    this.maxDist = Math.max(world.width, world.depth) * 1.25;
    this.minPitch = 0.3;
    this.maxPitch = 1.48;
    // Goal state and smoothed state.
    this.goal = { x: world.width / 2, z: world.depth / 2, dist: this.maxDist * 0.75, yaw: 0, pitch: 1.05 };
    this.cur = { ...this.goal, y: 0 };
    this.dragging = null;
    this.last = { x: 0, y: 0 };
    /** Set by the view: (clientX, clientY) -> {x, y, z} on the ground or null. */
    this.pickGround = null;
    this.bind();
  }

  bind() {
    const el = this.el;
    this.onKeyDown = (e) => {
      if (!this.enabled || isTyping(e)) return;
      this.keys.add(e.code);
      if (e.code === 'Home' || e.code === 'KeyH') this.overview();
    };
    this.onKeyUp = (e) => this.keys.delete(e.code);
    this.onBlur = () => this.keys.clear();
    this.onWheel = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      const amount = Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) / 100);
      const factor = Math.pow(1.18, amount);
      const before = this.goal.dist;
      this.goal.dist = THREE.MathUtils.clamp(this.goal.dist * factor, this.minDist, this.maxDist);
      // Zoom toward the point under the cursor.
      if (amount < 0 && this.pickGround) {
        const hit = this.pickGround(e.clientX, e.clientY);
        if (hit) {
          const k = 1 - this.goal.dist / before;
          this.goal.x += (hit.x - this.goal.x) * k;
          this.goal.z += (hit.z - this.goal.z) * k;
        }
      }
      this.clampGoal();
    };
    this.onDown = (e) => {
      if (!this.enabled) return;
      if (e.button === 2) this.dragging = 'pan';
      else if (e.button === 1) {
        this.dragging = 'rotate';
        e.preventDefault();
      } else return;
      this.last.x = e.clientX;
      this.last.y = e.clientY;
      el.setPointerCapture?.(e.pointerId);
    };
    this.onMove = (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.last.x;
      const dy = e.clientY - this.last.y;
      this.last.x = e.clientX;
      this.last.y = e.clientY;
      if (this.dragging === 'pan') {
        // Grab the land: move the world with the mouse.
        const scale = (this.goal.dist * 1.15) / this.el.clientHeight;
        this.panBy(-dx * scale, -dy * scale / Math.max(0.35, Math.sin(this.goal.pitch)));
      } else {
        this.goal.yaw -= dx * 0.006;
        this.goal.pitch = THREE.MathUtils.clamp(this.goal.pitch + dy * 0.005, this.minPitch, this.maxPitch);
      }
    };
    this.onUp = (e) => {
      if (this.dragging) el.releasePointerCapture?.(e.pointerId);
      this.dragging = null;
    };
    this.onContext = (e) => e.preventDefault();
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('contextmenu', this.onContext);
  }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    const el = this.el;
    el.removeEventListener('wheel', this.onWheel);
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointermove', this.onMove);
    el.removeEventListener('pointerup', this.onUp);
    el.removeEventListener('contextmenu', this.onContext);
  }

  /** Move the focus point in screen-aligned directions (right, toward the top of the screen). */
  panBy(right, down) {
    const s = Math.sin(this.goal.yaw);
    const c = Math.cos(this.goal.yaw);
    this.goal.x += right * c + down * s;
    this.goal.z += -right * s + down * c;
    this.clampGoal();
  }

  /** Jump the focus to a map point (minimap clicks). */
  lookAt(x, z, snap = false) {
    this.goal.x = x;
    this.goal.z = z;
    this.clampGoal();
    if (snap) {
      this.cur.x = this.goal.x;
      this.cur.z = this.goal.z;
    }
  }

  overview() {
    this.goal.x = this.world.width / 2;
    this.goal.z = this.world.depth / 2;
    this.goal.dist = this.maxDist * 0.75;
    this.goal.pitch = 1.05;
    this.goal.yaw = 0;
  }

  clampGoal() {
    const m = 8;
    this.goal.x = THREE.MathUtils.clamp(this.goal.x, -m, this.world.width + m);
    this.goal.z = THREE.MathUtils.clamp(this.goal.z, -m, this.world.depth + m);
  }

  getState() {
    const { x, z, dist, yaw, pitch } = this.goal;
    return { x, z, dist, yaw, pitch };
  }

  setState(s) {
    if (!s) return;
    Object.assign(this.goal, s);
    this.goal.dist = THREE.MathUtils.clamp(this.goal.dist, this.minDist, this.maxDist);
    this.clampGoal();
    Object.assign(this.cur, this.goal);
  }

  update(dt) {
    const g = this.goal;
    if (this.enabled) {
      let px = 0;
      let pz = 0;
      for (const code of this.keys) {
        const k = PAN_KEYS[code];
        if (k) {
          px += k[0];
          pz += k[1];
        }
      }
      const fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 2.5 : 1;
      if (px || pz) {
        const len = Math.hypot(px, pz);
        const speed = (40 + g.dist * 0.9) * fast * dt;
        this.panBy((px / len) * speed, (pz / len) * speed);
      }
      if (this.keys.has('KeyQ')) g.yaw += 1.6 * dt;
      if (this.keys.has('KeyE')) g.yaw -= 1.6 * dt;
      if (this.keys.has('KeyR')) g.pitch = Math.min(this.maxPitch, g.pitch + 1.0 * dt);
      if (this.keys.has('KeyF')) g.pitch = Math.max(this.minPitch, g.pitch - 1.0 * dt);
      if (this.keys.has('Equal') || this.keys.has('NumpadAdd')) g.dist = Math.max(this.minDist, g.dist * (1 - 1.6 * dt));
      if (this.keys.has('Minus') || this.keys.has('NumpadSubtract')) g.dist = Math.min(this.maxDist, g.dist * (1 + 1.6 * dt));
    }

    // Smooth toward the goal.
    const k = 1 - Math.exp(-dt * 10);
    const c = this.cur;
    c.x += (g.x - c.x) * k;
    c.z += (g.z - c.z) * k;
    c.dist += (g.dist - c.dist) * k;
    c.yaw += (g.yaw - c.yaw) * k;
    c.pitch += (g.pitch - c.pitch) * k;
    const ground = Math.max(0, this.world.sampleHeight(c.x, c.z));
    c.y += (ground - c.y) * (1 - Math.exp(-dt * 4));

    const cosP = Math.cos(c.pitch);
    const cam = this.camera;
    cam.position.set(
      c.x + Math.sin(c.yaw) * cosP * c.dist,
      c.y + Math.sin(c.pitch) * c.dist,
      c.z + Math.cos(c.yaw) * cosP * c.dist,
    );
    // Never dip under the land.
    const under = Math.max(0, this.world.sampleHeight(cam.position.x, cam.position.z)) + 2.5;
    if (cam.position.y < under) cam.position.y = under;
    cam.lookAt(c.x, c.y, c.z);
    // The earth shakes: the camera trembles, less as it dies away.
    if (this.shaking > 0.001) {
      const a = this.shaking * (0.4 + c.dist * 0.012);
      cam.position.x += (Math.random() - 0.5) * a;
      cam.position.y += (Math.random() - 0.5) * a * 0.6;
      cam.position.z += (Math.random() - 0.5) * a;
      this.shaking *= Math.exp(-dt * 1.6);
    }
  }

  /** Tremble for a moment, harder the bigger the amount. */
  shake(amount) {
    this.shaking = Math.min(2, (this.shaking ?? 0) + amount);
  }
}

function isTyping(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}
