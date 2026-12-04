// Minimap: the whole world at a glance, with the camera's view outlined.
// Click or drag on it to fly there.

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
