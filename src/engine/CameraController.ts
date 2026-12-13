import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

interface FlyTransition {
  startDir: THREE.Vector3;
  endDir: THREE.Vector3;
  startDist: number;
  endDist: number;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
  elapsed: number;
  duration: number;
}

export class CameraController {
  public readonly controls: OrbitControls;
  private readonly camera: THREE.PerspectiveCamera;
  private transition: FlyTransition | null = null;
  private followWorldOffset = new THREE.Vector3(0.32, 0.14, 0.36);
  private isFollowing = false;

  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.85;
    this.controls.minDistance = 1.16;
    this.controls.maxDistance = 32.0;

    // Cancel active fly-to when user grabs the globe manually
    this.controls.addEventListener('start', () => {
      this.transition = null;
    });
  }

  public setFollowMode(active: boolean): void {
    this.isFollowing = active;
    if (active) {
      this.transition = null;
    } else {
      // Smoothly return orbit pivot to Earth center
      const curDir = this.camera.position.clone().normalize();
      const curDist = Math.max(this.camera.position.length(), 1.5);
      this.flyToDirection(curDir, curDist, new THREE.Vector3(0, 0, 0), 0.9);
    }
  }

  public flyToDirection(
    worldDirection: THREE.Vector3,
    distance: number,
    target = new THREE.Vector3(0, 0, 0),
    duration = 1.35,
  ): void {
    this.isFollowing = false;
    const startOffset = this.camera.position.clone().sub(this.controls.target);
    const startDist = Math.max(startOffset.length(), 0.01);
    const startDir = startOffset.normalize();
    const endDir = worldDirection.clone().normalize();

    this.transition = {
      startDir,
      endDir,
      startDist,
      endDist: THREE.MathUtils.clamp(distance, this.controls.minDistance, this.controls.maxDistance),
      startTarget: this.controls.target.clone(),
      endTarget: target.clone(),
      elapsed: 0,
      duration,
    };
  }

  public update(dtSec: number, followTargetWorldPos?: THREE.Vector3 | null): void {
    // Altitude-adaptive rotation & zoom sensitivity so low Earth orbit feels buttery smooth
    const distFromOrigin = this.camera.position.length();
    const altFactor = THREE.MathUtils.clamp((distFromOrigin - 1.0) / 2.2, 0.14, 1.0);
    this.controls.rotateSpeed = 0.16 + altFactor * 0.46;
    this.controls.zoomSpeed = 0.45 + altFactor * 0.55;

    if (this.isFollowing && followTargetWorldPos) {
      // Smoothly follow orbital spacecraft while preserving user's relative orbit offset
      const prevTarget = this.controls.target;
      this.tmpVecA.subVectors(followTargetWorldPos, prevTarget);
      if (this.tmpVecA.lengthSq() > 0.25) {
        // First lock snap-smooth from wide view into chase range
        const chaseDir = followTargetWorldPos.clone().normalize();
        const tangent = new THREE.Vector3(-chaseDir.z, 0.35, chaseDir.x).normalize();
        this.followWorldOffset
          .copy(chaseDir)
          .multiplyScalar(0.32)
          .addScaledVector(tangent, 0.38);
        this.tmpVecB.copy(followTargetWorldPos).add(this.followWorldOffset);
        this.controls.target.lerp(followTargetWorldPos, Math.min(1, dtSec * 4.5));
        this.camera.position.lerp(this.tmpVecB, Math.min(1, dtSec * 4.5));
      } else {
        this.controls.target.add(this.tmpVecA);
        this.camera.position.add(this.tmpVecA);
      }
      this.controls.minDistance = 0.14;
      this.controls.update();
      return;
    }

    this.controls.minDistance = 1.16;

    if (this.transition) {
      this.transition.elapsed += dtSec;
      const rawT = Math.min(1, this.transition.elapsed / this.transition.duration);
      // Smooth quintic ease-in-out
      const t = rawT < 0.5 ? 16 * rawT * rawT * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 5) / 2;

      // Spherical interpolation between startDir and endDir so camera glides over the globe instead of clipping through it
      const dot = THREE.MathUtils.clamp(this.transition.startDir.dot(this.transition.endDir), -1, 1);
      const omega = Math.acos(dot);

      if (omega < 0.001) {
        this.tmpVecA.copy(this.transition.endDir);
      } else if (Math.abs(Math.PI - omega) < 0.01) {
        // Near-antipodal safeguard: detour cleanly through an orthogonal mid-axis
        const ortho = new THREE.Vector3(0, 1, 0);
        if (Math.abs(this.transition.startDir.dot(ortho)) > 0.9) ortho.set(1, 0, 0);
        ortho.crossVectors(this.transition.startDir, ortho).normalize();
        this.tmpVecA
          .copy(this.transition.startDir)
          .multiplyScalar(Math.cos(t * Math.PI))
          .addScaledVector(ortho, Math.sin(t * Math.PI))
          .normalize();
      } else {
        const sinOmega = Math.sin(omega);
        const w1 = Math.sin((1 - t) * omega) / sinOmega;
        const w2 = Math.sin(t * omega) / sinOmega;
        this.tmpVecA
          .copy(this.transition.startDir)
          .multiplyScalar(w1)
          .addScaledVector(this.transition.endDir, w2)
          .normalize();
      }

      // Gentle arc lift when traveling across hemispheres
      const arcBoost = Math.sin(t * Math.PI) * Math.min(0.45, omega * 0.16);
      const dist = THREE.MathUtils.lerp(this.transition.startDist, this.transition.endDist, t) + arcBoost;

      this.controls.target.lerpVectors(this.transition.startTarget, this.transition.endTarget, t);
      this.camera.position.copy(this.controls.target).addScaledVector(this.tmpVecA, dist);

      if (rawT >= 1) {
        this.transition = null;
      }
    }

    this.controls.update();
  }

  public dispose(): void {
    this.controls.dispose();
  }
}
