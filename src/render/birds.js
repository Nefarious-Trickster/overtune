// Birds: small flocks wheeling over the land near the camera, drawn in code.
// They are scenery, not creatures of the sim: they come and go with the view.
// Each bird is a body and two wings, the wings turned each frame to flap.
import * as THREE from 'three';

const FLOCKS = 7;
const PER = 9;
const RANGE = 150;

function wingGeometry(side) {
  // A swept wing from the shoulder outward, flat, with a little sweep back.
  const g = new THREE.BufferGeometry();
  const s = side;
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.12, s * 0.62, 0.02, -0.12, 0, 0, -0.14, 0, 0, 0.12, s * 0.62, 0.02, -0.12, s * 0.3, 0.01, 0.1], 3));
  g.computeVertexNormals();
  return g;
}

export class Birds {
  constructor(scene, data) {
    this.data = data;
    this.group = new THREE.Group();
    this.group.name = 'birds';
    scene.add(this.group);
    const mat = new THREE.MeshLambertMaterial({ color: 0x2e2a28, side: THREE.DoubleSide });
    const n = FLOCKS * PER;
    const body = new THREE.ConeGeometry(0.07, 0.42, 4).rotateX(Math.PI / 2);
    this.body = new THREE.InstancedMesh(body, mat, n);
    this.left = new THREE.InstancedMesh(wingGeometry(-1), mat, n);
    this.right = new THREE.InstancedMesh(wingGeometry(1), mat, n);
    for (const m of [this.body, this.left, this.right]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
    this.flocks = [];
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.w = new THREE.Quaternion();
    this.p = new THREE.Vector3();
    this.s = new THREE.Vector3(1, 1, 1);
    this.e = new THREE.Euler();
    this.time = 0;
  }

  /** A new flock somewhere around the camera. */
  spawn(cx, cz) {
    const a = Math.random() * Math.PI * 2;
    const d = 30 + Math.random() * (RANGE - 40);
    return {
      x: cx + Math.cos(a) * d,
      z: cz + Math.sin(a) * d,
      r: 10 + Math.random() * 22,
      spin: (Math.random() < 0.5 ? -1 : 1) * (0.18 + Math.random() * 0.15),
      drift: Math.random() * Math.PI * 2,
      phase: Math.random() * Math.PI * 2,
      alt: 9 + Math.random() * 10,
      size: 1.1 + Math.random() * 0.6,
      birds: Array.from({ length: PER }, () => ({ ox: (Math.random() - 0.5) * 7, oz: (Math.random() - 0.5) * 7, oy: (Math.random() - 0.5) * 2.5, flap: Math.random() * 6, rate: 7 + Math.random() * 3 })),
    };
  }

  update(dt, cam) {
    if (!cam) return;
    this.time += dt;
    const step = Math.min(dt, 0.1);
    const { m, q, w, p, s, e } = this;
    // Keep flocks near the camera; when one strays out of range, it is replaced.
    while (this.flocks.length < FLOCKS) this.flocks.push(this.spawn(cam.x, cam.z));
    // Seen from high up they would be specks: hide them.
    const show = cam.y < 260;
    this.group.visible = show;
    if (!show) return;
    let k = 0;
    for (let f = 0; f < this.flocks.length; f++) {
      const fl = this.flocks[f];
      fl.phase += fl.spin * step;
      fl.x += Math.cos(fl.drift) * 1.2 * step;
      fl.z += Math.sin(fl.drift) * 1.2 * step;
      if ((fl.x - cam.x) ** 2 + (fl.z - cam.z) ** 2 > (RANGE + 40) ** 2) {
        this.flocks[f] = this.spawn(cam.x, cam.z);
        continue;
      }
      const ground = Math.max(0, this.data.heightAt(fl.x, fl.z));
      // Round and round, the leader's heading along the circle.
      const cx = fl.x + Math.cos(fl.phase) * fl.r;
      const cz = fl.z + Math.sin(fl.phase) * fl.r;
      const heading = Math.atan2(-Math.sin(fl.phase) * fl.spin, Math.cos(fl.phase) * fl.spin);
      for (const b of fl.birds) {
        const wob = Math.sin(this.time * 0.7 + b.flap) * 0.6;
        p.set(cx + b.ox + wob, ground + fl.alt + b.oy + Math.sin(this.time * 1.3 + b.flap) * 0.3, cz + b.oz - wob);
        // Glide a while, then flap.
        const beat = Math.sin(this.time * 0.35 + b.flap) > -0.2 ? Math.sin(this.time * b.rate + b.flap) * 0.55 : 0.08;
        e.set(0, heading, Math.sign(fl.spin) * 0.25);
        q.setFromEuler(e);
        s.setScalar(fl.size);
        m.compose(p, q, s);
        this.body.setMatrixAt(k, m);
        w.setFromAxisAngle(new THREE.Vector3(0, 0, 1), beat).premultiply(q);
        m.compose(p, w, s);
        this.right.setMatrixAt(k, m);
        w.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -beat).premultiply(q);
        m.compose(p, w, s);
        this.left.setMatrixAt(k, m);
        k++;
      }
    }
    for (const mesh of [this.body, this.left, this.right]) {
      mesh.count = k;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    this.group.parent?.remove(this.group);
    for (const mesh of [this.body, this.left, this.right]) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
  }
}
