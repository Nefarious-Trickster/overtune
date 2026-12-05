// WorldView: everything that draws a world. It reads the World but never
// changes it, so the simulation stays independent of rendering.
import * as THREE from 'three';
import { mulberry32, seedFrom } from '../sim/rng.js';
import { sharedUniforms } from './shaders.js';
import { TerrainData } from './terrainData.js';
import { Terrain } from './terrain.js';
import { Water, Sky, Clouds } from './atmosphere.js';
import { GodCamera } from './godCamera.js';
import { buildOverlayTexture } from './overlays.js';
import { Flora } from './flora.js';
import { loadNatureAssets } from './assets.js';
import { buildImpostors } from './impostors.js';
import { reportProblem } from './report.js';
import { PostStack } from './post.js';
import { COLORS } from './palette.js';
import { CreatureView, loadCreatureModels } from './life.js';
import { SettlementView, loadBuildingModels } from './settlements.js';
import { Effects } from './effects.js';
import { Birds } from './birds.js';
import { CHUNK } from './terrain.js';

/** Ambient occlusion looks this many cells out, so edits refresh this far around. */
const AO_REACH = 13;

/** Graphics presets. */
export const QUALITY = {
  low: { label: 'Low', pixelRatio: 1, shadows: 0, samples: 0, bloom: false, terrain: 0.7, flora: 'low' },
  medium: { label: 'Medium', pixelRatio: 1.5, shadows: 2048, samples: 4, bloom: true, terrain: 0.85, flora: 'medium' },
  high: { label: 'High', pixelRatio: 2, shadows: 4096, samples: 4, bloom: true, terrain: 1, flora: 'high' },
};

const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _p = new THREE.Vector3();

export class WorldView {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.5, 6000);
    this.sky = new Sky(this.scene, this.renderer);
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.002);
    this.scene.fog.color = sharedUniforms.uFogColor.value;

    // The sun casts real shadows from a box that follows the camera.
    this.sun = new THREE.DirectionalLight(new THREE.Color(COLORS.sun), 3.0);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(new THREE.Color(COLORS.hemiSky), new THREE.Color(COLORS.hemiGround), 0.35);
    this.scene.add(this.hemi);

    this.hemiBase = this.hemi.intensity;
    this.post = new PostStack(this.renderer, this.scene, this.camera);
    this.effects = new Effects(this);
    /** Cells changed by the simulation, waiting to be redrawn. */
    this.dirtyHeight = null;
    this.dirtyChunks = new Set();
    this.dirtyFlora = null;
    this.dirtyTimer = 0;
    /** Set when the minimap or overlay should be redrawn. */
    this.mapDirty = false;
    this.assets = null;
    loadNatureAssets().then((a) => {
      if (a) {
        try {
          a.impostors = buildImpostors(this.renderer, a);
        } catch (e) {
          reportProblem('The distant trees could not be drawn, so simple shapes stand in', e);
        }
      }
      this.assets = a;
      if (a && this.flora) this.flora.setAssets(a);
    });
    this.creatureModels = null;
    // Start fetching building models now; the settlement view picks them up.
    loadBuildingModels();
    loadCreatureModels().then((m) => {
      this.creatureModels = m;
      if (m) this.creatures?.setModels(m);
    });
    this.world = null;
    this.overlayKey = null;
    this.overlayTex = null;
    this.time = 0;
    this.ray = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.qualityKey = null;
    this.setQuality('high');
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
    this.post?.setSize();
  }

  setQuality(key) {
    const q = QUALITY[key] ?? QUALITY.high;
    this.qualityKey = QUALITY[key] ? key : 'high';
    this.quality = q;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    const shadows = q.shadows > 0;
    this.renderer.shadowMap.enabled = shadows;
    this.sun.castShadow = shadows;
    if (shadows && this.sun.shadow.mapSize.x !== q.shadows) {
      this.sun.shadow.mapSize.set(q.shadows, q.shadows);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.post.configure({ samples: q.samples, bloom: q.bloom });
    this.resize();
    if (this.terrain) {
      this.terrain.quality = q.terrain;
      this.terrain.setShadows(shadows);
    }
    this.flora?.setQuality(q.flora, shadows);
    this.creatures?.setShadows(shadows);
    this.settlements?.setShadows(shadows);
    // Every material must recompile when shadows switch on or off.
    this.scene.traverse((o) => {
      if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true;
    });
  }

  /** Show a world. Pass the previous camera state to keep the view. */
  setWorld(world, cameraState) {
    this.clearWorld();
    this.world = world;
    this.data = new TerrainData(world);
    this.terrain = new Terrain(world, this.data, this.scene);
    this.terrain.quality = this.quality.terrain;
    this.terrain.setShadows(this.quality.shadows > 0);
    this.flora = new Flora(world, this.data, this.scene, this.terrain);
    this.flora.setQuality(this.quality.flora, this.quality.shadows > 0);
    if (this.assets) this.flora.setAssets(this.assets);
    this.water = new Water(world, this.scene);
    this.creatures = new CreatureView(world, this.data, this.scene);
    this.creatures.setShadows(this.quality.shadows > 0);
    if (this.creatureModels) this.creatures.setModels(this.creatureModels);
    this.settlements = new SettlementView(this);
    this.settlements.setShadows(this.quality.shadows > 0);
    this.birds = new Birds(this.scene, this.data);
    this.dirtyHeight = null;
    this.dirtyChunks.clear();
    this.dirtyFlora = null;
    this.clouds = new Clouds(world, this.scene, mulberry32(seedFrom(String(world.params.seed)) + 7));
    this.controls = new GodCamera(this.camera, this.canvas, world);
    this.controls.pickGround = (x, y) => this.pick(x, y);
    if (cameraState) this.controls.setState(cameraState);
    else this.controls.setState(this.controls.goal);
    this.controls.update(0.016);
    if (this.overlayKey) this.setOverlay(this.overlayKey);
    // Build the visible terrain straight away so the first frame is complete.
    this.updateStreaming(1000);
    this.flora.update(this.camera.position, 1000);
  }

  clearWorld() {
    if (!this.world) return;
    this.terrain.dispose();
    this.flora.dispose();
    this.creatures.dispose();
    this.settlements?.dispose();
    this.birds?.dispose();
    this.effects.clear();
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

  /** The simulation changed some cells; redraw them soon. */
  markChanged({ x0, z0, x1, z1, what }) {
    const grow = (r) => (r ? { x0: Math.min(r.x0, x0), z0: Math.min(r.z0, z0), x1: Math.max(r.x1, x1), z1: Math.max(r.z1, z1) } : { x0, z0, x1, z1 });
    if (what === 'height') {
      this.dirtyHeight = grow(this.dirtyHeight);
      // Buildings stand on the ground, wherever it now is.
      if (this.settlements && this.world.settlements.length) this.settlements.dirty = true;
    } else {
      for (let cz = Math.floor(z0 / CHUNK); cz <= Math.floor((z1 - 1) / CHUNK); cz++) {
        for (let cx = Math.floor(x0 / CHUNK); cx <= Math.floor((x1 - 1) / CHUNK); cx++) this.dirtyChunks.add(cz * 4096 + cx);
      }
    }
  }

  /** Redraw what the simulation changed: land edits at once, the rest in batches. */
  flushChanges(dt) {
    const h = this.dirtyHeight;
    if (h) {
      this.dirtyHeight = null;
      const r = AO_REACH;
      this.data.update(h.x0 - r, h.z0 - r, h.x1 + r, h.z1 + r);
      this.terrain.invalidate(h.x0 - r, h.z0 - r, h.x1 + r, h.z1 + r);
      this.water.update(h.x0 - 1, h.z0 - 1, h.x1 + 1, h.z1 + 1);
      const f = this.dirtyFlora;
      this.dirtyFlora = f ? { x0: Math.min(f.x0, h.x0), z0: Math.min(f.z0, h.z0), x1: Math.max(f.x1, h.x1), z1: Math.max(f.z1, h.z1) } : h;
      this.mapDirty = true;
    }
    this.dirtyTimer -= dt;
    if (this.dirtyTimer > 0) return;
    this.dirtyTimer = 0.3;
    if (this.dirtyFlora) {
      const f = this.dirtyFlora;
      this.flora.invalidate(f.x0 - 1, f.z0 - 1, f.x1 + 1, f.z1 + 1);
      this.dirtyFlora = null;
    }
    if (this.dirtyChunks.size) {
      // A busy world changes ground every day: redraw the nearest chunks first,
      // a few milliseconds' worth at a time, and the rest on later frames.
      const cam = this.camera.position;
      const keys = [...this.dirtyChunks];
      const far = (k) => ((k % 4096) * CHUNK + CHUNK / 2 - cam.x) ** 2 + (Math.floor(k / 4096) * CHUNK + CHUNK / 2 - cam.z) ** 2;
      if (keys.length > 1) keys.sort((a, b) => far(a) - far(b));
      const t0 = performance.now();
      for (const key of keys) {
        const cx = key % 4096;
        const cz = Math.floor(key / 4096);
        const x0 = cx * CHUNK;
        const z0 = cz * CHUNK;
        this.data.update(x0 - 1, z0 - 1, x0 + CHUNK + 1, z0 + CHUNK + 1);
        this.terrain.invalidate(x0 + 1, z0 + 1, x0 + CHUNK - 2, z0 + CHUNK - 2);
        this.flora.invalidate(x0 + 1, z0 + 1, x0 + CHUNK - 2, z0 + CHUNK - 2);
        this.dirtyChunks.delete(key);
        if (performance.now() - t0 > 4) break;
      }
      this.mapDirty = true;
      // Come back next frame for what is left.
      if (this.dirtyChunks.size) this.dirtyTimer = 0;
    }
  }

  /** Point the sun's shadow box at what the camera is looking at. */
  updateSun() {
    const c = this.controls.cur;
    const dir = sharedUniforms.uSunDir.value;
    const ext = THREE.MathUtils.clamp(c.dist * 1.25, 40, 700);
    const cam = this.sun.shadow.camera;
    const size = this.sun.shadow.mapSize.x;
    // Snap the centre to whole shadow texels so edges do not shimmer as we move.
    const texel = (ext * 2) / size;
    const up = Math.abs(dir.y) > 0.99 ? _X : _Y;
    _r.crossVectors(up, dir).normalize();
    _u.crossVectors(dir, _r);
    _p.set(c.x, Math.max(0, c.y ?? 0), c.z);
    const a = Math.round(_p.dot(_r) / texel) * texel;
    const b = Math.round(_p.dot(_u) / texel) * texel;
    const d = _p.dot(dir);
    _p.copy(_r).multiplyScalar(a).addScaledVector(_u, b).addScaledVector(dir, d);
    this.sun.target.position.copy(_p);
    this.sun.position.copy(_p).addScaledVector(dir, 400);
    this.sun.target.updateMatrixWorld();
    if (cam.right !== ext) {
      cam.left = -ext;
      cam.right = ext;
      cam.top = ext;
      cam.bottom = -ext;
      cam.near = 1;
      cam.far = 900;
      cam.updateProjectionMatrix();
    }
    this.sun.shadow.normalBias = 0.02 + ext * 0.0006;
  }

  update(dt) {
    if (!this.world) return;
    this.time += dt;
    sharedUniforms.uTime.value = this.time;
    this.controls.update(dt);
    sharedUniforms.uCamPos.value.copy(this.camera.position);
    const vd = this.viewDistance();
    sharedUniforms.uFogDensity.value = 0.62 / vd;
    this.scene.fog.density = sharedUniforms.uFogDensity.value;
    this.sky.follow(this.camera);
    this.clouds.update(this.time);
    this.updateSun();
    this.updateStreaming();
    this.flushChanges(dt);
    this.flora.update(this.camera.position, 2);
    this.creatures.update(dt, this.camera.position, this.camera);
    this.settlements.update(dt);
    this.birds.update(dt, this.camera.position);
    this.effects.update(dt, this.time);
    this.hemi.intensity = this.hemiBase + this.effects.flash * 9;
    // Tilt-shift reads as a miniature world close in; fade it out far away.
    const dist = this.controls.cur.dist;
  }

  render() {
    this.renderer.info.reset();
    this.post.draw();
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
      plants: this.flora?.chunks.size ?? 0,
      creatures: this.world?.creatures.length ?? 0,
      quality: this.qualityKey,
    };
  }

  dispose() {
    this.clearWorld();
    this.sky.dispose();
    this.post.dispose();
    window.removeEventListener('resize', this.onResize);
    this.renderer.dispose();
  }
}
