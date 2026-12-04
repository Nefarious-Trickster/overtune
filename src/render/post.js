// Post-processing: the frame is drawn into a linear, multisampled buffer, then
// bright highlights (lava, sun glints) bloom a little, a light finish adds a
// faint vignette and fine film grain, and OutputPass tone maps to the screen.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const FinishShader = {
  name: 'GenesisFinish',
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.18 },
    uSeed: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uSeed;
    varying vec2 vUv;
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 c = base.rgb;
      vec2 q = vUv - 0.5;
      c *= 1.0 - uVignette * smoothstep(0.2, 0.9, dot(q, q) * 2.0);
      float g = fract(sin(dot(vUv * 1000.0 + uSeed, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      c *= 1.0 + g * 0.025;
      gl_FragColor = vec4(max(c, 0.0), base.a);
    }
  `,
};

export class PostStack {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.enabled = true;
    this.samples = 4;
    this.bloomOn = true;
    this.build();
  }

  build() {
    this.composer?.dispose();
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: this.samples,
    });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.setPixelRatio(1);
    this.render = new RenderPass(this.scene, this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.14, 0.4, 0.97);
    this.bloom.enabled = this.bloomOn;
    this.grade = new ShaderPass(FinishShader);
    this.output = new OutputPass();
    this.composer.addPass(this.render);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.grade);
    this.composer.addPass(this.output);
    this.setSize();
  }

  configure({ samples, bloom }) {
    const rebuild = samples !== this.samples;
    this.samples = samples;
    this.bloomOn = bloom;
    if (rebuild) this.build();
    else this.bloom.enabled = bloom;
  }

  setSize() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.composer.setSize(size.x, size.y);
  }

  draw() {
    this.grade.uniforms.uSeed.value = (this.grade.uniforms.uSeed.value + 1.618) % 97;
    if (this.enabled) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.composer.dispose();
  }
}
