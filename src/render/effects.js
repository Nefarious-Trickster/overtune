// Visual effects for the powers: the brush ring, lightning, fire and smoke,
// rain storms, and puffs where things appear or die. They only read the world.
import * as THREE from 'three';
import { toonMaterial } from './materials.js';
import { hash2 } from '../sim/rng.js';

const hot = (r, g, b) => new THREE.Color(r, g, b);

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

    // Fire: flickering flame cones and rising smoke.
    const flameGeo = new THREE.ConeGeometry(0.22, 0.7, 6).translate(0, 0.35, 0);
    this.flames = new THREE.InstancedMesh(flameGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), 2000);
    this.flames.setColorAt(0, new THREE.Color());
    this.flames.count = 0;
    this.flames.frustumCulled = false;
    this.smoke = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.35, 1),
      toonMaterial({ color: 0xa49d94, transparent: true, opacity: 0.3, depthWrite: false }, { key: 'smoke', grain: 0.02 }),
      1500,
    );
    this.smoke.count = 0;
    this.smoke.frustumCulled = false;
    this.scene.add(this.flames, this.smoke);

    // Rain: falling streaks under dark storm clouds.
    this.drops = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.03, 1.2, 0.03),
      new THREE.MeshBasicMaterial({ color: 0xb8d4ec, transparent: true, opacity: 0.55, depthWrite: false }),
      5000,
    );
    this.drops.count = 0;
    this.drops.frustumCulled = false;
    this.stormClouds = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 2),
      toonMaterial({ color: 0x6d7380, transparent: true, opacity: 0.93 }, { key: 'storm', brushScale: 0.2, grain: 0.05 }),
      800,
    );
    this.stormClouds.count = 0;
    this.stormClouds.frustumCulled = false;
    this.stormClouds.castShadow = true;
    this.scene.add(this.drops, this.stormClouds);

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

    if (view.world) {
      this.updateFire(view.world, time);
      this.updateRain(view.world, time);
    }
  }

  updateFire(world, time) {
    const { m, q, p, s, c } = this;
    const W = world.width;
    const heightAt = (x, z) => this.view.data.heightAt(x, z);
    let n = 0;
    let k = 0;
    const cam = this.view.camera.position;
    for (const [i, heat] of world.fires) {
      if (n >= this.flames.instanceMatrix.count) break;
      const x = i % W;
      const z = (i - x) / W;
      if ((x - cam.x) ** 2 + (z - cam.z) ** 2 > 260 * 260) continue;
      const fl = world.flora[i] / 255;
      for (let j = 0; j < 2 && n < this.flames.instanceMatrix.count; j++) {
        const h1 = hash2(x * 3 + j, z, 77);
        const h2 = hash2(x, z * 3 + j, 91);
        const fx = x + (h1 - 0.5) * 0.8;
        const fz = z + (h2 - 0.5) * 0.8;
        const flick = 0.75 + 0.25 * Math.sin(time * (9 + h1 * 6) + h2 * 20);
        const size = (0.6 + heat * 0.9) * (0.5 + fl * 1.3) * (0.8 + h2 * 0.5);
        p.set(fx, heightAt(fx, fz) + (fl > 0.4 ? 0.8 : 0), fz);
        q.setFromAxisAngle(_up, h1 * 6);
        s.set(size * 0.9, size * flick * 1.6, size * 0.9);
        this.flames.setMatrixAt(n, m.compose(p, q, s));
        c.setRGB(2.6 + h1, 0.75 + h2 * 0.9, 0.12);
        this.flames.setColorAt(n, c);
        n++;
      }
      if (k < this.smoke.instanceMatrix.count && hash2(x, z, 5) < 0.5) {
        const rise = (time * 0.9 + hash2(x, z, 9) * 4) % 4;
        p.set(x + rise * 0.5, heightAt(x, z) + 2 + rise * 2, z + rise * 0.25);
        // Puffs swell as they rise, then thin away to nothing.
        s.setScalar(Math.sin((rise / 4) * Math.PI) * (0.9 + rise * 0.5));
        q.identity();
        this.smoke.setMatrixAt(k++, m.compose(p, q, s));
      }
    }
    this.flames.count = n;
    this.smoke.count = k;
    this.flames.instanceMatrix.needsUpdate = true;
    if (this.flames.instanceColor) this.flames.instanceColor.needsUpdate = true;
    this.smoke.instanceMatrix.needsUpdate = true;
  }

  updateRain(world, time) {
    const { m, q, p, s } = this;
    let d = 0;
    let cl = 0;
    const maxDrops = this.drops.instanceMatrix.count;
    const maxClouds = this.stormClouds.instanceMatrix.count;
    const total = world.storms.reduce((a, st) => a + st.radius * st.radius, 0) || 1;
    q.identity();
    world.storms.forEach((st, si) => {
      const ground = Math.max(0, this.view.data.heightAt(st.x, st.z));
      const base = ground + 22;
      const fade = Math.min(1, st.days / 3);
      // Clouds.
      const puffs = Math.min(40, Math.round(8 + st.radius * 1.5));
      for (let j = 0; j < puffs && cl < maxClouds; j++) {
        const a = hash2(si, j, 3) * Math.PI * 2;
        const r = Math.sqrt(hash2(j, si, 4)) * st.radius * 0.9;
        const size = (2.2 + hash2(j, j, si) * 2.6) * (0.6 + st.radius / 25) * fade;
        p.set(st.x + Math.cos(a) * r, base + hash2(si, j, 8) * 3, st.z + Math.sin(a) * r);
        s.set(size * 1.3, size * 0.7, size * 1.3);
        this.stormClouds.setMatrixAt(cl++, m.compose(p, q, s));
      }
      // Drops.
      const share = Math.min(maxDrops - d, Math.round((maxDrops * st.radius * st.radius) / total), Math.round(st.radius * st.radius * 6));
      for (let j = 0; j < share; j++) {
        const a = hash2(j, si, 11) * Math.PI * 2;
        const r = Math.sqrt(hash2(si, j, 12)) * st.radius;
        const x = st.x + Math.cos(a) * r;
        const z = st.z + Math.sin(a) * r;
        const top = base - 1;
        const bottom = Math.max(0, this.view.data.heightAt(x, z));
        const span = Math.max(1, top - bottom);
        const y = top - ((time * 38 + hash2(j, j, si + 1) * 100) % span);
        p.set(x, y, z);
        s.set(1, fade, 1);
        this.drops.setMatrixAt(d++, m.compose(p, q, s));
      }
    });
    this.drops.count = d;
    this.stormClouds.count = cl;
    this.drops.instanceMatrix.needsUpdate = true;
    this.stormClouds.instanceMatrix.needsUpdate = true;
  }

  clear() {
    for (const b of this.bolts) this.scene.remove(b.group);
    for (const p of this.puffs) this.scene.remove(p.mesh);
    this.bolts = [];
    this.puffs = [];
    this.flames.count = this.smoke.count = this.drops.count = this.stormClouds.count = 0;
    this.ring.hide();
  }
}

const _up = new THREE.Vector3(0, 1, 0);
