// WorldView: everything that draws a world. It reads the World but never
// changes it, so the simulation stays independent of rendering.
import * as THREE from '../../vendor/three.module.min.js';
import { mulberry32, seedFrom } from '../sim/rng.js';
import { sharedUniforms } from './shaders.js';
import { TerrainData } from './terrainData.js';
import { Terrain } from './terrain.js';
import { Water, Sky, Clouds } from './atmosphere.js';
import { GodCamera } from './godCamera.js';
import { buildOverlayTexture } from './overlays.js';

export class WorldView {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.5, 6000);
    this.sky = new Sky(this.scene);
    this.world = null;
    this.overlayKey = null;
    this.overlayTex = null;
    this.time = 0;
    this.ray = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.resize();
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Show a world. Pass the previous camera state to keep the view. */
  setWorld(world, cameraState) {
    this.clearWorld();
    this.world = world;
    this.data = new TerrainData(world);
    this.terrain = new Terrain(world, this.data, this.scene);
    this.water = new Water(world, this.scene);
    this.clouds = new Clouds(world, this.scene, mulberry32(seedFrom(String(world.params.seed)) + 7));
    this.controls = new GodCamera(this.camera, this.canvas, world);
    this.controls.pickGround = (x, y) => this.pick(x, y);
    if (cameraState) this.controls.setState(cameraState);
    else this.controls.setState(this.controls.goal);
    this.controls.update(0.016);
    if (this.overlayKey) this.setOverlay(this.overlayKey);
    // Build the visible terrain straight away so the first frame is complete.
    this.updateStreaming(1000);
  }

  clearWorld() {
    if (!this.world) return;
    this.terrain.dispose();
    this.water.dispose();
    this.clouds.dispose();
    this.controls.dispose();
    this.overlayTex?.dispose();
    this.overlayTex = null;
    this.world = null;
  }

  setOverlay(key) {
    this.overlayTex?.dispose();
    this.overlayTex = null;
    this.overlayKey = key || null;
    if (!this.world) return;
    if (key) this.overlayTex = buildOverlayTexture(this.world, key);
    this.terrain.setOverlay(this.overlayTex);
  }

  viewDistance() {
    const d = this.controls.cur.dist;
    const size = Math.max(this.world.width, this.world.depth);
    return Math.min(size * 2.4, Math.max(260, d * 2.6 + 220));
  }

  updateStreaming(budget = 5) {
    return this.terrain.update(this.camera.position, this.viewDistance(), budget);
  }

  update(dt) {
    if (!this.world) return;
    this.time += dt;
    sharedUniforms.uTime.value = this.time;
    this.controls.update(dt);
    sharedUniforms.uCamPos.value.copy(this.camera.position);
    const vd = this.viewDistance();
    sharedUniforms.uFogDensity.value = 0.62 / vd;
    this.sky.follow(this.camera);
    this.updateStreaming();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * The point of land or water under a screen position, or null.
   * Marches the ray over the heightmap, which is exact at any level of detail.
   */
  pick(clientX, clientY) {
    if (!this.world) return null;
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    const o = this.ray.ray.origin;
    const d = this.ray.ray.direction;
    const w = this.world;
    const ground = (x, z) => Math.max(0, w.sampleHeight(x, z));
    let t = 0;
    let prev = 0;
    const maxT = 6000;
    while (t < maxT) {
      const x = o.x + d.x * t;
      const y = o.y + d.y * t;
      const z = o.z + d.z * t;
      if (y <= ground(x, z)) {
        // Refine between prev and t.
        let lo = prev;
        let hi = t;
        for (let k = 0; k < 12; k++) {
          const mid = (lo + hi) / 2;
          const mx = o.x + d.x * mid;
          const mz = o.z + d.z * mid;
          if (o.y + d.y * mid <= ground(mx, mz)) hi = mid;
          else lo = mid;
        }
        const hx = o.x + d.x * hi;
        const hz = o.z + d.z * hi;
        if (hx < 0 || hz < 0 || hx > w.width - 1 || hz > w.depth - 1) {
          return { x: hx, y: 0, z: hz, outside: true };
        }
        return { x: hx, y: ground(hx, hz), z: hz, outside: false };
      }
      if (d.y > 0 && y > 400) return null;
      prev = t;
      t += Math.max(0.4, t * 0.006);
    }
    return null;
  }

  /** Ground points under the four screen corners, for the minimap frame. */
  viewFootprint() {
    const pts = [];
    const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
    for (const [x, y] of corners) {
      this.ndc.set(x, y * 0.98);
      this.ray.setFromCamera(this.ndc, this.camera);
      const o = this.ray.ray.origin;
      const d = this.ray.ray.direction;
      let t = d.y < -0.01 ? -o.y / d.y : 3000;
      t = Math.min(t, 3000);
      pts.push([o.x + d.x * t, o.z + d.z * t]);
    }
    return pts;
  }

  stats() {
    const info = this.renderer.info;
    return {
      calls: info.render.calls,
      triangles: info.render.triangles,
      chunks: this.terrain?.stats.chunks ?? 0,
    };
  }

  dispose() {
    this.clearWorld();
    this.sky.dispose();
    window.removeEventListener('resize', this.onResize);
    this.renderer.dispose();
  }
}
