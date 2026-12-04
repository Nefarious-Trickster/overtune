// Post-processing: the frame is drawn into a linear, multisampled buffer, then
// lava and sun glints bloom, a final pass grades the colour like a painting
// (warm lights, cool shadows, a soft vignette, a little tilt-shift blur at the
// top and bottom of the frame) and OutputPass tone maps to the screen.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const GradeShader = {
  name: 'GenesisGrade',
  uniforms: {
    tDiffuse: { value: null },
    uTexel: { value: new THREE.Vector2(1 / 1024, 1 / 1024) },
    uTilt: { value: 0.6 },
    uVignette: { value: 0.32 },
    uSaturation: { value: 1.1 },
    uWarm: { value: new THREE.Vector3(1.04, 1.0, 0.94) },
    uCool: { value: new THREE.Vector3(0.93, 0.98, 1.08) },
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
    uniform vec2 uTexel;
    uniform float uTilt;
    uniform float uVignette;
    uniform float uSaturation;
    uniform vec3 uWarm;
    uniform vec3 uCool;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 c = base.rgb;
      // Tilt-shift: blur grows toward the top and bottom of the frame.
      float band = smoothstep(0.22, 0.5, abs(vUv.y - 0.54)) * uTilt;
      if (band > 0.01) {
        vec3 acc = c;
        float r = band * 3.2;
        const int N = 8;
        for (int i = 0; i < N; i++) {
          float a = float(i) * 2.39996 + 0.5;
          float k = sqrt((float(i) + 0.5) / float(N));
          acc += texture2D(tDiffuse, vUv + vec2(cos(a), sin(a)) * uTexel * r * k * 2.0).rgb;
        }
        c = acc / float(N + 1);
      }
      // Painterly grade: lights lean warm, shadows lean cool.
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c *= mix(uCool, uWarm, smoothstep(0.05, 0.6, l));
      c = mix(vec3(l), c, uSaturation);
      // Vignette.
      vec2 q = vUv - 0.5;
      c *= 1.0 - uVignette * smoothstep(0.25, 0.85, dot(q, q) * 2.2);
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
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.32, 0.55, 0.92);
    this.bloom.enabled = this.bloomOn;
    this.grade = new ShaderPass(GradeShader);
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
    this.grade.uniforms.uTexel.value.set(1 / size.x, 1 / size.y);
  }

  /** Tilt-shift is strongest close in, where it reads as a miniature world. */
  setTilt(amount) {
    this.grade.uniforms.uTilt.value = amount;
  }

  draw() {
    if (this.enabled) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.composer.dispose();
  }
}
