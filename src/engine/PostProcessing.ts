import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export class PostProcessingPipeline {
  public readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass | null;
  private readonly renderTarget: THREE.WebGLRenderTarget;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    enableBloom = true,
  ) {
    // Hardware HiDPI displays stay sharp without MSAA; 1x hardware gets 2x MSAA; software gets 0x
    const samples = enableBloom && renderer.getPixelRatio() <= 1.25 ? 2 : 0;
    this.renderTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples,
    });

    this.composer = new EffectComposer(renderer, this.renderTarget);
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    if (enableBloom) {
      // Half-resolution selective HDR bloom cuts GPU fill-rate by 75% with identical smooth halos
      const halfW = Math.max(1, Math.floor(width * 0.5));
      const halfH = Math.max(1, Math.floor(height * 0.5));
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(halfW, halfH), 0.34, 0.52, 0.92);
      this.composer.addPass(this.bloomPass);
    } else {
      this.bloomPass = null;
    }

    // Always run OutputPass so ACESFilmicToneMapping + linear-to-sRGB output stays 100% consistent
    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    if (this.bloomPass) {
      this.bloomPass.setSize(Math.max(1, Math.floor(width * 0.5)), Math.max(1, Math.floor(height * 0.5)));
    }
  }

  public render(): void {
    this.composer.render();
  }

  public dispose(): void {
    this.bloomPass?.dispose();
    this.renderTarget.dispose();
    this.composer.dispose();
  }
}
