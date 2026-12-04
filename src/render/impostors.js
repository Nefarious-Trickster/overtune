// Impostors: the tree models drawn once, from the side, into a texture atlas,
// then shown in the middle distance as camera-facing cards. They look like the
// close-up trees for a fraction of the cost, and cast tree-shaped shadows
// (the shadow pass turns each card to face the sun).
import * as THREE from 'three';
import { litMaterial } from './materials.js';
import { reportProblem } from './report.js';

/** Far kind -> models to draw, and the leaf colour (sRGB) to draw them with. */
const KINDS = {
  broadleaf: { models: ['CommonTree_1', 'CommonTree_3', 'CommonTree_4'], leaf: '#58752f' },
  pine: { models: ['Pine_1', 'Pine_4'], leaf: '#35512f' },
  snowpine: { models: ['Pine_2'], leaf: '#bccacf' },
  swamptree: { models: ['TwistedTree_1'], leaf: '#5c6631' },
  deadtree: { models: ['DeadTree_1', 'DeadTree_3'], leaf: '#000000' },
  bush: { models: ['Bush_Common'], leaf: '#526f30' },
};
const CELL = 256;
const COLS = 4;

const BILLBOARD = /* glsl */ `
  vec3 bbBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float bbS = length(instanceMatrix[1].xyz);
  vec3 bbR = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
  vec3 bbU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  // Mostly upright, leaning a little toward the view when seen from above.
  vec3 bbUp = normalize(mix(vec3(0.0, 1.0, 0.0), bbU, 0.3));
  vec3 bbW = bbBase + bbR * (position.x * bbS) + bbUp * (position.y * bbS);
  vec4 mvPosition = viewMatrix * vec4(bbW, 1.0);
  gl_Position = projectionMatrix * mvPosition;
`;

function billboardShader(shader, lit) {
  shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', BILLBOARD + (lit
    ? `
      // A rounded crown: normals bend out to the sides and up.
      vec3 bbToCam = normalize(cameraPosition - bbBase);
      vec3 bbN = normalize(bbToCam * 0.8 + bbR * position.x * 1.4 + vec3(0.0, 0.55, 0.0));
      vNormal = normalize((viewMatrix * vec4(bbN, 0.0)).xyz);`
    : ''));
  shader.vertexShader = shader.vertexShader.replace('#include <worldpos_vertex>', `
    #if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
      vec4 worldPosition = vec4(bbW, 1.0);
    #endif`);
}

/**
 * Draw the impostor atlas.
 * @returns {{ material: THREE.Material, kinds: Record<string, THREE.BufferGeometry[]> } | null}
 */
export function buildImpostors(renderer, assets) {
  const cells = [];
  for (const [kind, k] of Object.entries(KINDS)) for (const name of k.models) if (assets.models[name]) cells.push({ kind, name, leaf: k.leaf });
  if (!cells.length) return null;
  const rows = Math.ceil(cells.length / COLS);
  const target = new THREE.WebGLRenderTarget(CELL * COLS, CELL * rows, {
    // 8-bit sRGB draws and mipmaps everywhere WebGL 2 runs.
    type: THREE.UnsignedByteType,
    colorSpace: THREE.SRGBColorSpace,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const scene = new THREE.Scene();
  // Ambient light of π gives back each surface's own colour, to be lit later.
  scene.add(new THREE.AmbientLight(0xffffff, Math.PI));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const prev = {
    target: renderer.getRenderTarget(),
    color: renderer.getClearColor(new THREE.Color()),
    alpha: renderer.getClearAlpha(),
    tone: renderer.toneMapping,
  };
  renderer.setRenderTarget(target);
  // Clear to a leafy colour so edges do not darken as the atlas shrinks.
  renderer.setClearColor(0x3c4a2a, 0);
  renderer.clear();
  const kinds = {};
  const tint = new THREE.Color();
  cells.forEach((cell, n) => {
    const model = assets.models[cell.name];
    const group = new THREE.Group();
    const box = new THREE.Box3();
    for (const part of model.parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, 1);
      mesh.setMatrixAt(0, new THREE.Matrix4());
      if (part.material.userData.tinted) tint.set(cell.leaf);
      else tint.setRGB(1, 1, 1);
      mesh.setColorAt(0, tint);
      mesh.frustumCulled = false;
      group.add(mesh);
      part.geometry.computeBoundingBox();
      box.union(part.geometry.boundingBox);
    }
    scene.add(group);
    const w = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
    const h = box.max.y - box.min.y;
    const S = Math.max(w, h) * 1.04;
    const pad = S * 0.02;
    camera.left = -S / 2;
    camera.right = S / 2;
    camera.bottom = -pad;
    camera.top = S - pad;
    camera.position.set(0, 0, 50);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const col = n % COLS;
    const row = Math.floor(n / COLS);
    target.viewport.set(col * CELL, row * CELL, CELL, CELL);
    target.scissor.set(col * CELL, row * CELL, CELL, CELL);
    target.scissorTest = true;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    scene.remove(group);
    // The card: S wide and tall, its base at the tree's foot.
    const g = new THREE.PlaneGeometry(S, S);
    g.translate(0, S / 2 - pad, 0);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (col + uv.getX(i)) / COLS, (row + uv.getY(i)) / rows);
    }
    (kinds[cell.kind] ??= []).push(g);
  });
  target.scissorTest = false;
  target.viewport.set(0, 0, CELL * COLS, CELL * rows);
  target.scissor.set(0, 0, CELL * COLS, CELL * rows);
  // Make sure something was drawn: a blank atlas would make every far tree vanish.
  const probe = new Uint8Array(4 * 16);
  let drawn = 0;
  for (let n = 0; n < cells.length; n++) {
    const col = n % COLS;
    const row = Math.floor(n / COLS);
    renderer.readRenderTargetPixels(target, col * CELL + CELL / 2 - 2, row * CELL + CELL / 2 - 2, 4, 4, probe);
    for (let i = 3; i < probe.length; i += 4) if (probe[i] > 0) drawn++;
  }
  renderer.setRenderTarget(prev.target);
  renderer.setClearColor(prev.color, prev.alpha);
  if (!drawn) {
    target.dispose();
    reportProblem('The distant trees could not be drawn on this device, so simple shapes stand in');
    return null;
  }
  const material = litMaterial(
    { map: target.texture, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.85 },
    { key: 'impostor', extra: (shader) => billboardShader(shader, true) },
  );
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: target.texture, alphaTest: 0.4, side: THREE.DoubleSide });
  depth.onBeforeCompile = (shader) => billboardShader(shader, false);
  material.userData.depth = depth;
  return { material, kinds, target };
}
