// Visual effects for the powers: the brush ring, lightning, fire and smoke,
// rain storms, and puffs where things appear or die. They only read the world.
import * as THREE from 'three';
import { FireView } from './fire.js';
import { StormView } from './storms.js';
import { hash2 } from '../sim/rng.js';

const hot = (r, g, b) => new THREE.Color(r, g, b);

/** A round fade for flood water: solid in the middle, gone at the rim. */
function floodTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 20, 64, 64, 64);
  grad.addColorStop(0, '#fff');
  grad.addColorStop(0.75, '#ddd');
  grad.addColorStop(1, '#000');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  return t;
}

// ---------------------------------------------------------------- brush ring

class BrushRing {
  constructor(scene) {
    this.segments = 72;
    const pos = new Float32Array((this.segments + 1) * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.material = new THREE.LineBasicMaterial({ color: 0xffe7a8, transparent: true, opacity: 0.9, depthTest: false, toneMapped: false });
    this.line = new THREE.Line(geo, this.material);
    this.line.frustumCulled = false;
    this.line.renderOrder = 10;
    this.line.visible = false;
    // A soft dot in the middle.
    this.dot = new THREE.Mesh(
      new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffe7a8, transparent: true, opacity: 0.35, depthTest: false, toneMapped: false }),
    );
    this.dot.renderOrder = 10;
    this.dot.visible = false;
    scene.add(this.line, this.dot);
  }

  show(x, z, radius, color, heightAt) {
    const p = this.line.geometry.attributes.position;
    for (let i = 0; i <= this.segments; i++) {
      const a = (i / this.segments) * Math.PI * 2;
      const px = x + Math.cos(a) * radius;
      const pz = z + Math.sin(a) * radius;
      p.setXYZ(i, px, Math.max(0, heightAt(px, pz)) + 0.12, pz);
    }
    p.needsUpdate = true;
    this.material.color.set(color);
    this.dot.material.color.set(color);
    this.dot.position.set(x, Math.max(0, heightAt(x, z)) + 0.12, z);
    this.dot.scale.setScalar(Math.max(0.15, radius * 0.08));
    this.line.visible = this.dot.visible = true;
  }

  hide() {
    this.line.visible = this.dot.visible = false;
  }
}

// ---------------------------------------------------------------- lightning

function boltPath(x, y, z, rand) {
  const pts = [];
  const top = y + 70;
  let px = x + (rand() - 0.5) * 14;
  let pz = z + (rand() - 0.5) * 14;
  const n = 14;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const ty = top + (y - top) * t;
    const jx = i === n ? x : px + (x - px) * t + (rand() - 0.5) * 4 * (1 - t);
    const jz = i === n ? z : pz + (z - pz) * t + (rand() - 0.5) * 4 * (1 - t);
    pts.push(new THREE.Vector3(jx, ty, jz));
  }
  return pts;
}

function tubeFor(points, radius) {
  const path = new THREE.CurvePath();
  for (let i = 0; i < points.length - 1; i++) path.add(new THREE.LineCurve3(points[i], points[i + 1]));
  return new THREE.TubeGeometry(path, points.length * 2, radius, 5, false);
}

// ---------------------------------------------------------------- effects

export class Effects {
  constructor(view) {
    this.view = view;
    this.scene = view.scene;
    this.ring = new BrushRing(this.scene);
    this.bolts = [];
    this.puffs = [];
    this.flash = 0;
    this.boltMaterial = new THREE.MeshBasicMaterial({ color: hot(6, 6.5, 9), toneMapped: true });
    this.glowMaterial = new THREE.MeshBasicMaterial({ color: hot(1.6, 1.8, 3), transparent: true, opacity: 0.35, depthWrite: false });

    this.puffGeo = new THREE.IcosahedronGeometry(1, 1);

    // Disasters: falling stars on their way down, and flood waters by event.
    this.stars = [];
    this.floods = new Map();
    this.starMaterial = new THREE.MeshBasicMaterial({ color: hot(9, 5, 2.2) });
    this.floodTexture = floodTexture();

    // Fire: flames, sparks, smoke and glow (fire.js).
    this.fire = new FireView(view);

    // Rain storms: clouds, veils of rain, streaks and shadow (storms.js).
    this.storms = new StormView(view);

    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.p = new THREE.Vector3();
    this.s = new THREE.Vector3();
    this.c = new THREE.Color();
  }

  // ---- one-off effects

  lightning(x, z) {
    const y = Math.max(0, this.view.data.heightAt(x, z));
    const rand = Math.random;
    const main = boltPath(x, y, z, rand);
    const group = new THREE.Group();
    group.add(new THREE.Mesh(tubeFor(main, 0.12), this.boltMaterial));
    group.add(new THREE.Mesh(tubeFor(main, 0.45), this.glowMaterial));
    // A few forks.
    for (let k = 0; k < 3; k++) {
      const from = main[2 + Math.floor(rand() * 8)];
      const fork = [from.clone()];
      for (let i = 1; i < 5; i++) {
        fork.push(fork[i - 1].clone().add(new THREE.Vector3((rand() - 0.5) * 4, -3 - rand() * 3, (rand() - 0.5) * 4)));
      }
      group.add(new THREE.Mesh(tubeFor(fork, 0.06), this.boltMaterial));
    }
    this.scene.add(group);
    this.bolts.push({ group, life: 0.42 });
    this.flash = 1;
    this.puff(x, y, z, 0xe8e2d4, 1.6, 0.9);
  }

  /** A soft expanding puff (spawning, dying, smiting). */
  puff(x, y, z, color = 0xffffff, size = 0.6, life = 0.8) {
    const mesh = new THREE.Mesh(this.puffGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false }));
    mesh.position.set(x, y + size * 0.4, z);
    mesh.scale.setScalar(size * 0.3);
    this.scene.add(mesh);
    this.puffs.push({ mesh, life, max: life, size });
  }

  /** A gout of dragon fire, from the beast's jaws down onto a roof. */
  breath(fx, fy, fz, x, z) {
    const y = Math.max(0, this.view.data.heightAt(x, z));
    for (let k = 0; k <= 7; k++) {
      const f = k / 7;
      const px = fx + (x - fx) * f;
      const pz = fz + (z - fz) * f;
      const py = fy + (y - fy) * f - Math.sin(f * Math.PI) * 0.6;
      this.puff(px, py, pz, k < 3 ? 0xffe08a : k < 6 ? 0xff8a2a : 0xd8401a, 0.5 + f * 1.4, 0.35 + f * 0.5);
    }
  }

  /** A shaft of light from above, for smiting. */
  smite(x, z, radius) {
    const y = Math.max(0, this.view.data.heightAt(x, z));
    const geo = new THREE.CylinderGeometry(radius * 0.6, radius, 60, 20, 1, true).translate(0, 30, 0);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: hot(3, 2.2, 1.1), transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }));
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.puffs.push({ mesh, life: 0.5, max: 0.5, size: 0, beam: true });
    this.puff(x, y, z, 0xffd27a, radius * 1.2, 0.7);
  }

  /** A falling star: a bright head streaking down to the ground, then the blast. */
  meteor(x, z, r) {
    const y = Math.max(0, this.view.data.heightAt(x, z));
    const head = new THREE.Mesh(this.puffGeo, this.starMaterial);
    head.scale.setScalar(Math.max(0.8, r * 0.18));
    const from = new THREE.Vector3(x - 60, y + 140, z - 35);
    head.position.copy(from);
    this.scene.add(head);
    this.stars.push({ head, from, to: new THREE.Vector3(x, y, z), t: 0, r, trail: 0 });
  }

  blast(x, z, r) {
    const y = Math.max(0, this.view.data.heightAt(x, z));
    this.flash = 1.4;
    this.puff(x, y, z, 0xfff0c0, r * 2.2, 0.6);
    for (let k = 0; k < 10; k++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * r * 1.4;
      this.puff(x + Math.cos(a) * d, y, z + Math.sin(a) * d, k < 4 ? 0xff8a3a : 0x5a5048, r * (0.6 + Math.random() * 0.6), 1.6 + Math.random() * 1.5);
    }
    this.view.controls.shake?.(1.2);
  }

  /** Dust where buildings fell in an earthquake. */
  dust(points) {
    for (const [x, z] of points.slice(0, 40)) {
      const y = Math.max(0, this.view.data.heightAt(x, z));
      this.puff(x, y, z, 0xb7a68c, 2.4, 2.2);
    }
  }

  /** Smoke and fire from an erupting volcano. */
  plume(x, z) {
    const y = Math.max(0, this.view.data.heightAt(x, z)) + 1;
    for (let k = 0; k < 3; k++) {
      this.puff(x + (Math.random() - 0.5) * 3, y + Math.random() * 3, z + (Math.random() - 0.5) * 3, k ? 0x3a3532 : 0xff7a2a, k ? 5 + Math.random() * 4 : 2.5, k ? 4 + Math.random() * 2 : 0.9);
    }
  }

  /** Flood water, a sheet at its level that thins out to its edge. */
  water(id, x, z, r, level) {
    let mesh = this.floods.get(id);
    if (!mesh) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x4b7480, roughness: 0.12, metalness: 0.05, transparent: true, opacity: 0.82, alphaMap: this.floodTexture, depthWrite: false });
      mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 72).rotateX(-Math.PI / 2), mat);
      mesh.renderOrder = 2;
      this.scene.add(mesh);
      this.floods.set(id, mesh);
    }
    mesh.position.set(x, level, z);
    mesh.scale.setScalar(r);
  }

  dryUp(id) {
    const mesh = this.floods.get(id);
    if (!mesh) return;
    this.scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    this.floods.delete(id);
  }

  // ---- per frame

  update(dt, time) {
    const view = this.view;
    for (const b of this.bolts) {
      b.life -= dt;
      b.group.visible = b.life > 0 && (b.life > 0.3 || Math.sin(b.life * 90) > -0.2);
    }
    for (const b of this.bolts.filter((x) => x.life <= 0)) {
      this.scene.remove(b.group);
      b.group.traverse((o) => o.geometry?.dispose());
    }
    this.bolts = this.bolts.filter((x) => x.life > 0);
    for (const p of this.puffs) {
      p.life -= dt;
      const t = 1 - Math.max(0, p.life) / p.max;
      if (p.beam) {
        p.mesh.material.opacity = 0.45 * (1 - t);
        p.mesh.scale.set(1 - t * 0.6, 1, 1 - t * 0.6);
      } else {
        p.mesh.scale.setScalar(p.size * (0.3 + t * 0.9));
        p.mesh.material.opacity = 0.8 * (1 - t) * (1 - t);
        p.mesh.position.y += dt * p.size * 0.6;
      }
    }
    for (const p of this.puffs.filter((x) => x.life <= 0)) {
      this.scene.remove(p.mesh);
      p.mesh.material.dispose();
      if (p.beam) p.mesh.geometry.dispose();
    }
    this.puffs = this.puffs.filter((x) => x.life > 0);
    this.flash = Math.max(0, this.flash - dt * 3.5);
    for (const st of this.stars) {
      st.t = Math.min(1, st.t + dt / 0.55);
      st.head.position.lerpVectors(st.from, st.to, st.t * st.t);
      st.trail -= dt;
      if (st.trail <= 0) {
        st.trail = 0.03;
        const p = st.head.position;
        this.puff(p.x, p.y, p.z, 0xffb070, st.r * 0.35, 0.5);
      }
      if (st.t >= 1) {
        this.scene.remove(st.head);
        this.blast(st.to.x, st.to.z, st.r);
      }
    }
    this.stars = this.stars.filter((st) => st.t < 1);

    if (view.world) {
      this.fire.update(view.world, time, dt);
      this.updateRain(view.world, time);
    }
  }

  updateRain(world, time) {
    this.storms.update(world, time, this.flash);
  }

  clear() {
    for (const b of this.bolts) this.scene.remove(b.group);
    for (const p of this.puffs) this.scene.remove(p.mesh);
    this.bolts = [];
    this.puffs = [];
    for (const st of this.stars) this.scene.remove(st.head);
    this.stars = [];
    for (const id of [...this.floods.keys()]) this.dryUp(id);
    this.storms.clear();
    this.fire.clear();
    this.ring.hide();
  }
}

