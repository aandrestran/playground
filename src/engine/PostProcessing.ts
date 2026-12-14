import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export class PostProcessingPipeline {
  public readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass | null;
  private readonly isSoftware: boolean;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    enableBloom = true,
  ) {
    this.isSoftware = !enableBloom;
    const gl = renderer.getContext();
    const supportsHalfFloatRT = Boolean(
      gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'),
    );
    const rtType = supportsHalfFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const samples = enableBloom && renderer.getPixelRatio() <= 1.25 ? 2 : 0;
    const renderTarget = new THREE.WebGLRenderTarget(width, height, {
      type: rtType,
      samples,
    });

    this.composer = new EffectComposer(renderer, renderTarget);
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    if (enableBloom && supportsHalfFloatRT) {
      // Half-resolution selective HDR bloom cuts GPU fill-rate by 75% consistently on both init and resize
      const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.34, 0.52, 0.92);
      const baseSetSize = bloom.setSize.bind(bloom);
      bloom.setSize = (w: number, h: number) =>
        baseSetSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
      this.bloomPass = bloom;
      this.composer.addPass(this.bloomPass);
    } else {
      this.bloomPass = null;
    }

    // Always run OutputPass so ACESFilmicToneMapping + linear-to-sRGB output stays 100% consistent
    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    const wantSamples = !this.isSoftware && pixelRatio <= 1.25 ? 2 : 0;
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (rt && rt.samples !== wantSamples) {
        rt.samples = wantSamples;
        rt.dispose();
      }
    }
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  public render(): void {
    this.composer.render();
  }

  public dispose(): void {
    for (const pass of this.composer.passes) {
      pass.dispose();
    }
    this.composer.dispose();
  }
}
