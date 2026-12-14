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

const MIN_EARTH_CLEARANCE_RADIUS = 1.18;

/**
 * Slerps unit vector `from` toward unit vector `to` by fraction `t` in [0, 1],
 * taking a deterministic orthogonal detour for near-antipodal vectors so cameras
 * arc cleanly around Earth instead of cutting through the planet's interior.
 */
export function slerpUnitDirections(
  from: THREE.Vector3,
  to: THREE.Vector3,
  t: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const dot = THREE.MathUtils.clamp(from.dot(to), -1, 1);
  const omega = Math.acos(dot);

  if (omega < 1e-5) {
    return out.copy(to).normalize();
  }

  // Orthonormal tangent inside the exact (from, to) plane; only pick an arbitrary
  // detour axis when vectors are genuinely collinear/antipodal (|to - (from·to)from| < 1e-6).
  const tangent = to.clone().addScaledVector(from, -dot);
  if (tangent.lengthSq() < 1e-12) {
    const ref = Math.abs(from.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    tangent.crossVectors(from, ref).normalize();
  } else {
    tangent.normalize();
  }

  const angle = t * omega;
  return out
    .copy(from)
    .multiplyScalar(Math.cos(angle))
    .addScaledVector(tangent, Math.sin(angle))
    .normalize();
}

/**
 * Computes the desired chase-camera world position behind and slightly above a spacecraft.
 */
export function computeChaseCameraPosition(
  followTargetWorldPos: THREE.Vector3,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const radial = followTargetWorldPos.clone().normalize();
  const refAxis = Math.abs(radial.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const tangent = new THREE.Vector3().crossVectors(refAxis, radial).normalize();
  return out
    .copy(followTargetWorldPos)
    .addScaledVector(radial, 0.30)
    .addScaledVector(tangent, 0.36);
}

/**
 * Advances one frame of collision-safe spherical chase-camera acquisition around Earth.
 * Returns true once BOTH target and camera position have converged to chase range.
 */
export function stepCollisionSafeChaseAcquisition(
  cameraPos: THREE.Vector3,
  controlsTarget: THREE.Vector3,
  followTargetWorldPos: THREE.Vector3,
  dtSec: number,
): boolean {
  const desiredCamPos = computeChaseCameraPosition(followTargetWorldPos);
  const alpha = 1 - Math.exp(-Math.max(0, dtSec) * 4.5);

  const curDir = cameraPos.lengthSq() > 1e-6 ? cameraPos.clone().normalize() : new THREE.Vector3(0, 0, 1);
  const curRadius = Math.max(cameraPos.length(), MIN_EARTH_CLEARANCE_RADIUS);
  const endDir = desiredCamPos.clone().normalize();
  const endRadius = Math.max(desiredCamPos.length(), MIN_EARTH_CLEARANCE_RADIUS);

  const omega = Math.acos(THREE.MathUtils.clamp(curDir.dot(endDir), -1, 1));
  const nextDir = slerpUnitDirections(curDir, endDir, alpha);

  // Maintain extra orbital altitude while sweeping across hemispheres so camera never grazes Earth
  const transitFloor = omega > 0.25 ? Math.max(endRadius, 1.38) : MIN_EARTH_CLEARANCE_RADIUS;
  const nextRadius = Math.max(THREE.MathUtils.lerp(curRadius, endRadius, alpha), transitFloor);

  cameraPos.copy(nextDir).multiplyScalar(nextRadius);
  controlsTarget.lerp(followTargetWorldPos, alpha);

  const targetDist = controlsTarget.distanceTo(followTargetWorldPos);
  const camDist = cameraPos.distanceTo(desiredCamPos);
  if (targetDist < 0.025 && camDist < 0.05) {
    controlsTarget.copy(followTargetWorldPos);
    cameraPos.copy(desiredCamPos);
    return true;
  }
  return false;
}

export class CameraController {
  public readonly controls: OrbitControls;
  private readonly camera: THREE.PerspectiveCamera;
  private transition: FlyTransition | null = null;
  private isFollowing = false;
  private isAcquiringFollow = false;
  private hasLastFollowTarget = false;
  private readonly lastFollowTarget = new THREE.Vector3();

  private readonly tmpVecA = new THREE.Vector3();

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
      if (this.isFollowing && this.isAcquiringFollow) {
        if (this.camera.position.length() < MIN_EARTH_CLEARANCE_RADIUS) {
          this.camera.position.setLength(MIN_EARTH_CLEARANCE_RADIUS);
        }
        this.isAcquiringFollow = false;
        this.hasLastFollowTarget = false;
      }
    });
  }

  public setFollowMode(active: boolean): void {
    const wasFollowing = this.isFollowing;
    this.isFollowing = active;
    if (active) {
      this.transition = null;
      // Always acquire cleanly whenever entering follow mode or switching target spacecraft
      this.isAcquiringFollow = true;
      this.hasLastFollowTarget = false;
    } else {
      this.isAcquiringFollow = false;
      this.hasLastFollowTarget = false;
      if (wasFollowing) {
        // Smoothly return orbit pivot to Earth center
        const curDir = this.camera.position.clone().normalize();
        const curDist = Math.max(this.camera.position.length(), 1.5);
        this.flyToDirection(curDir, curDist, new THREE.Vector3(0, 0, 0), 0.9);
      }
    }
  }

  public flyToDirection(
    worldDirection: THREE.Vector3,
    distance: number,
    target = new THREE.Vector3(0, 0, 0),
    duration = 1.35,
  ): void {
    this.isFollowing = false;
    this.isAcquiringFollow = false;
    this.hasLastFollowTarget = false;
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
      if (this.isAcquiringFollow) {
        const acquired = stepCollisionSafeChaseAcquisition(
          this.camera.position,
          this.controls.target,
          followTargetWorldPos,
          dtSec,
        );
        if (acquired) {
          this.isAcquiringFollow = false;
          this.lastFollowTarget.copy(followTargetWorldPos);
          this.hasLastFollowTarget = true;
        }
      } else {
        // Preserve user's relative orbit offset by applying ONLY spacecraft frame-to-frame displacement
        if (this.hasLastFollowTarget) {
          this.tmpVecA.subVectors(followTargetWorldPos, this.lastFollowTarget);
          this.controls.target.add(this.tmpVecA);
          this.camera.position.add(this.tmpVecA);
        }
        this.lastFollowTarget.copy(followTargetWorldPos);
        this.hasLastFollowTarget = true;
      }
      this.controls.minDistance = 0.14;
      this.controls.update();
      // Guarantee camera never clips inside Earth while orbiting a low-Earth spacecraft
      if (this.camera.position.length() < 1.12) {
        this.camera.position.setLength(1.12);
      }
      return;
    }

    this.controls.minDistance = 1.16;

    if (this.transition) {
      this.transition.elapsed += dtSec;
      const rawT = Math.min(1, this.transition.elapsed / this.transition.duration);
      // Smooth quintic ease-in-out
      const t = rawT < 0.5 ? 16 * rawT * rawT * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 5) / 2;

      const dot = THREE.MathUtils.clamp(this.transition.startDir.dot(this.transition.endDir), -1, 1);
      const omega = Math.acos(dot);
      slerpUnitDirections(this.transition.startDir, this.transition.endDir, t, this.tmpVecA);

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
