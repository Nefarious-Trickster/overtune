// Minimap: the whole world at a glance, with the camera's view outlined.
// Click or drag on it to fly there.
import { TIERS, bannerOf } from '../sim/settlements.js';

export class Minimap {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.base = null;
    this.view = null;
    this.dragging = false;
    const go = (e) => {
      if (!this.view?.world) return;
      const r = canvas.getBoundingClientRect();
      const w = this.view.world;
      const x = ((e.clientX - r.left) / r.width) * w.width;
      const z = ((e.clientY - r.top) / r.height) * w.depth;
      this.view.controls.lookAt(x, z);
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.dragging = true;
      canvas.setPointerCapture(e.pointerId);
      go(e);
    });
    canvas.addEventListener('pointermove', (e) => this.dragging && go(e));
    canvas.addEventListener('pointerup', () => (this.dragging = false));
  }

  /** Redraw the map image from terrain colours, or from an overlay texture. */
  setWorld(view, overlayTex = null) {
    if (this.view?.world !== view.world) this.terrainBase = null;
    this.view = view;
    const w = view.world;
    const W = w.width;
    const D = w.depth;
    const img = new ImageData(W, D);
    const px = img.data;
    const col = view.data.color;
    const nor = view.data.normal;
    const ov = overlayTex?.image?.data;
    for (let i = 0; i < W * D; i++) {
      const h = w.height[i];
      let r, g, b;
      if (ov) {
        r = ov[i * 4] / 255;
        g = ov[i * 4 + 1] / 255;
        b = ov[i * 4 + 2] / 255;
      } else if (h <= 0) {
        const d = Math.min(1, -h / 22);
        r = 0.35 - d * 0.25;
        g = 0.72 - d * 0.45;
        b = 0.75 - d * 0.32;
      } else {
        r = col[i * 3];
        g = col[i * 3 + 1];
        b = col[i * 3 + 2];
      }
      // Hill shading from the north-west.
      let s = 1;
      if (h > 0) s = 0.78 + (nor[i * 3] * -0.6 + nor[i * 3 + 2] * -0.6 + nor[i * 3 + 1]) * 0.25;
      px[i * 4] = Math.min(255, r * s * 255);
      px[i * 4 + 1] = Math.min(255, g * s * 255);
      px[i * 4 + 2] = Math.min(255, b * s * 255);
      px[i * 4 + 3] = 255;
    }
    const off = document.createElement('canvas');
    off.width = W;
    off.height = D;
    off.getContext('2d').putImageData(img, 0, 0);
    this.base = off;
    if (!ov) this.terrainBase = off;
    this.draw();
  }

  draw() {
    const { ctx, canvas, base, view } = this;
    if (!base || !view?.world) return;
    const s = canvas.width;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(base, 0, 0, s, s);
    const w = view.world;
    // Settlements and the land they work.
    for (const st of w.settlements) {
      if (!st.settled) continue;
      const px = (st.x / w.width) * s;
      const pz = (st.z / w.depth) * s;
      const r = Math.max(2, (st.radius / w.width) * s);
      const colour = st.tier === 'ruin' ? '#8a8378' : bannerOf(st);
      if (st.tier !== 'ruin') {
        ctx.beginPath();
        ctx.arc(px, pz, r, 0, Math.PI * 2);
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.globalAlpha = 0.8;
        ctx.strokeStyle = colour;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.arc(px, pz, 1.8 + (TIERS[st.tier]?.rank ?? 0) * 0.45, 0, Math.PI * 2);
      ctx.fillStyle = colour;
      ctx.fill();
      ctx.strokeStyle = 'rgba(20, 16, 10, 0.8)';
      ctx.stroke();
    }
    const pts = view.viewFootprint();
    ctx.beginPath();
    pts.forEach(([x, z], i) => {
      const px = (x / w.width) * s;
      const pz = (z / w.depth) * s;
      if (i) ctx.lineTo(px, pz);
      else ctx.moveTo(px, pz);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 240, 200, 0.12)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 236, 190, 0.95)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  /** A small image of the map for save slots. */
  thumbnail(size = 96) {
    const src = this.terrainBase ?? this.base;
    if (!src) return null;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    c.getContext('2d').drawImage(src, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.8);
  }
}
