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

type Overview = (aspect: number) => { direction: THREE.Vector3; distance: number; target?: THREE.Vector3 };

/** Flying to a view, closing in on a satellite, riding along with it, or holding still. */
export type CameraMotion = 'flying' | 'approaching' | 'following' | 'still';

const PLACE_FRAME_GLIDE_SEC = 0.25;

/**
 * Shifts the projection so a focused place clears the place card, leaving the orbit
 * target, zoom and shared viewpoint intact. Changes glide in real time, and picking
 * always matches the frame on screen.
 */
export class PlaceFraming {
  private readonly from = new THREE.Vector2();
  private readonly to = new THREE.Vector2();
  /** Fractions of the frame. Negative x moves the view right and positive y moves it up. */
  private readonly shift = new THREE.Vector2();
  private elapsed = 0;
  private duration = 0;

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  /** Aim at a card in a width × height frame. A card without a size recenters the view. */
  setCard(width: number, height: number, cardWidth: number, cardHeight: number, { instant = false } = {}): void {
    const target = new THREE.Vector2();
    if (cardWidth > 0 && cardHeight > 0 && width > 0 && height > 0) {
      // The bottom sheet spans the screen. A side card occupies at most 56% of it.
      if (cardWidth > width * 0.75) target.set(0, cardHeight / (2 * height));
      else target.set(-cardWidth / (2 * width), 0);
    }
    if (target.equals(this.to)) return;
    this.from.copy(this.shift);
    this.to.copy(target);
    this.elapsed = 0;
    this.duration = instant ? 0 : PLACE_FRAME_GLIDE_SEC;
    if (instant) this.update(0);
  }

  /** The view is still gliding toward its frame. */
  get moving(): boolean {
    return !this.shift.equals(this.to);
  }

  /** Advance a glide by real elapsed seconds, so it ends on time even at low frame rates. */
  update(dtSec: number): void {
    if (this.shift.equals(this.to)) return;
    this.elapsed += dtSec > 0 ? dtSec : 0;
    const t = this.duration > 0 ? this.elapsed / this.duration : 1;
    // Ease out, like the card's entrance.
    if (t >= 1) this.shift.copy(this.to);
    else this.shift.lerpVectors(this.from, this.to, 1 - (1 - t) ** 3);
    this.apply();
  }

  /** Apply the current shift, for example after a capture that removed it. */
  apply(): void {
    const { x, y } = this.shift;
    if (x === 0 && y === 0) {
      this.camera.clearViewOffset();
      return;
    }
    // Measure the view in aspect units so setViewOffset keeps the camera's aspect
    // ratio. The offsets remain fractions of the frame, which survive a resize.
    const aspect = this.camera.aspect;
    this.camera.setViewOffset(aspect, 1, x * aspect, y, aspect, 1);
  }
}

/** Keep the same fraction of the short edge occupied by the projected sphere. */
export function orbitalDistance(aspect: number): number {
  const wideDistance = 3.35;
  if (aspect >= 1) return wideDistance;
  // Screen-space radius at distance d is proportional to 1 / sqrt(d² - 1).
  return Math.sqrt(1 + (wideDistance ** 2 - 1) / Math.max(0.01, aspect) ** 2);
}

/** The visual lunar orbit is 9.5 Earth radii. Use the long axis of the screen for the pair. */
export function earthMoonFrame(moon: THREE.Vector3, sun: THREE.Vector3, aspect: number) {
  const target = moon.clone().multiplyScalar(4.4);
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3().crossVectors(up, moon).normalize();
  if (side.dot(sun) < 0) side.negate();
  if (aspect < 1) {
    // Looking from above the orbital plane places the two bodies one above the other.
    // Leave a small horizontal component so OrbitControls never hits its polar limit.
    const direction = up.multiplyScalar(moon.y < 0 ? -1 : 1)
      .addScaledVector(moon, -Math.abs(moon.y) - 0.25).addScaledVector(side, 0.035).normalize();
    return { direction, distance: 20.5, target };
  }
  const direction = side.multiplyScalar(0.94).addScaledVector(up, 0.14).addScaledVector(moon, -0.22).normalize();
  return { direction, distance: Math.max(12.8, 17.5 / aspect), target };
}

const MIN_EARTH_CLEARANCE_RADIUS = 1.18;
const HARD_EARTH_CLEARANCE_RADIUS = 1.12;
const DEFAULT_MIN_DISTANCE = 1.16;
const CHASE_MIN_DISTANCE = 0.14;
const MAX_CHASE_ACQUISITION_SEC = 2.4;

/** A shared chase viewpoint stays close to its pivot without tracking a moving spacecraft. */
function orbitMinimum(target: THREE.Vector3): number {
  return target.lengthSq() < 1e-6 ? DEFAULT_MIN_DISTANCE : CHASE_MIN_DISTANCE;
}

function isFiniteVec3(v: THREE.Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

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
  const clampedT = THREE.MathUtils.clamp(Number.isFinite(t) ? t : 0, 0, 1);
  if (clampedT <= 0) {
    return out.copy(from).normalize();
  }
  if (clampedT >= 1) {
    return out.copy(to).normalize();
  }

  const dot = THREE.MathUtils.clamp(from.dot(to), -1, 1);
  const omega = Math.acos(dot);

  if (omega < 1e-4) {
    return out.copy(from).lerp(to, clampedT).normalize();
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

  const angle = clampedT * omega;
  return out
    .copy(from)
    .multiplyScalar(Math.cos(angle))
    .addScaledVector(tangent, Math.sin(angle))
    .normalize();
}

/**
 * Computes the desired chase-camera world position behind and slightly above a spacecraft.
 * When `tangentHint` is supplied, it is parallel-transported smoothly around the orbit to
 * eliminate discontinuous polar flips.
 */
export function computeChaseCameraPosition(
  followTargetWorldPos: THREE.Vector3,
  out = new THREE.Vector3(),
  tangentHint?: THREE.Vector3 | null,
): THREE.Vector3 {
  const radial =
    followTargetWorldPos.lengthSq() > 1e-8
      ? followTargetWorldPos.clone().normalize()
      : new THREE.Vector3(1, 0, 0);
  const tangent = new THREE.Vector3();

  if (tangentHint && isFiniteVec3(tangentHint) && tangentHint.lengthSq() > 1e-8) {
    tangent.copy(tangentHint).addScaledVector(radial, -tangentHint.dot(radial));
  }

  if (tangent.lengthSq() < 1e-6) {
    const refAxis = Math.abs(radial.y) < 0.98 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    tangent.crossVectors(refAxis, radial);
  }
  tangent.normalize();

  if (tangentHint) {
    tangentHint.copy(tangent);
  }

  return out
    .copy(followTargetWorldPos)
    .addScaledVector(radial, 0.30)
    .addScaledVector(tangent, 0.36);
}

/**
 * Advances one frame of collision-safe spherical chase-camera acquisition around Earth.
 * Supports co-moving orbital frame compensation when `prevFollowTargetPos` is provided so
 * acquisition converges reliably even at 1000x-10000x simulation time scales.
 * Returns true once BOTH target and camera position have converged to chase range.
 */
export function stepCollisionSafeChaseAcquisition(
  cameraPos: THREE.Vector3,
  controlsTarget: THREE.Vector3,
  followTargetWorldPos: THREE.Vector3,
  dtSec: number,
  prevFollowTargetPos?: THREE.Vector3 | null,
  tangentHint?: THREE.Vector3 | null,
): boolean {
  const safeDt = Number.isFinite(dtSec) ? Math.max(0, dtSec) : 0;

  // Co-rotate camera and target with the spacecraft's frame-to-frame orbital arc so fast
  // accelerated LEO motion never outruns exponential chase acquisition.
  if (
    prevFollowTargetPos &&
    isFiniteVec3(prevFollowTargetPos) &&
    prevFollowTargetPos.lengthSq() > 1e-8 &&
    followTargetWorldPos.lengthSq() > 1e-8
  ) {
    const prevDir = prevFollowTargetPos.clone().normalize();
    const curDir = followTargetWorldPos.clone().normalize();
    if (prevDir.dot(curDir) < 1 - 1e-10) {
      const orbitQuat = new THREE.Quaternion().setFromUnitVectors(prevDir, curDir);
      cameraPos.applyQuaternion(orbitQuat);
      controlsTarget.applyQuaternion(orbitQuat);
      if (tangentHint && tangentHint.lengthSq() > 1e-8) {
        tangentHint.applyQuaternion(orbitQuat).normalize();
      }
    }
  }

  const desiredCamPos = computeChaseCameraPosition(followTargetWorldPos, new THREE.Vector3(), tangentHint);
  const alpha = 1 - Math.exp(-safeDt * 4.5);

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
  private overview: Overview | null = null;
  private isFollowing = false;
  private isAcquiringFollow = false;
  private acquireElapsedSec = 0;
  private hasLastFollowTarget = false;
  private hasLatestFollowTarget = false;
  private readonly lastFollowTarget = new THREE.Vector3();
  private readonly latestFollowTarget = new THREE.Vector3();
  private readonly chaseTangentHint = new THREE.Vector3();

  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.85;
    this.controls.minDistance = DEFAULT_MIN_DISTANCE;
    this.controls.maxDistance = 32.0;

    // Cancel active fly-to when user grabs the globe manually without stranding controls.target
    this.controls.addEventListener('start', () => {
      this.overview = null;
      if (this.transition) {
        this.controls.target.copy(this.transition.endTarget);
        this.transition = null;
        this.enforceEarthClearance();
      }
      if (this.isFollowing && this.isAcquiringFollow) {
        if (this.hasLatestFollowTarget) {
          this.controls.target.copy(this.latestFollowTarget);
          this.lastFollowTarget.copy(this.latestFollowTarget);
          this.hasLastFollowTarget = true;
        }
        this.isAcquiringFollow = false;
        this.acquireElapsedSec = 0;
        this.enforceEarthClearance(MIN_EARTH_CLEARANCE_RADIUS);
      }
    });
  }

  private enforceEarthClearance(minRadius = HARD_EARTH_CLEARANCE_RADIUS): void {
    const lenSq = this.camera.position.lengthSq();
    if (lenSq < minRadius * minRadius) {
      if (lenSq < 1e-8) {
        this.camera.position.set(0, 0, minRadius);
      } else {
        this.camera.position.setLength(minRadius);
      }
      this.camera.lookAt(this.controls.target);
    }
  }

  /** OrbitControls retains drag velocity across camera moves. Consume it without
   * moving the starting pose, even when very few frames run during a flight. */
  private clearDragMomentum(): void {
    if (!this.controls.enableDamping) return;
    this.tmpVecA.copy(this.camera.position);
    this.tmpVecB.copy(this.controls.target);
    this.tmpQuat.copy(this.camera.quaternion);
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    this.camera.position.copy(this.tmpVecA);
    this.controls.target.copy(this.tmpVecB);
    this.camera.quaternion.copy(this.tmpQuat);
  }

  public get motion(): CameraMotion {
    if (this.transition) return 'flying';
    if (!this.isFollowing) return 'still';
    return this.isAcquiringFollow ? 'approaching' : 'following';
  }

  /** Following a satellite, or flying in to follow one. */
  public get following(): boolean {
    return this.isFollowing;
  }

  public setFollowMode(active: boolean): void {
    const wasFollowing = this.isFollowing;
    this.isFollowing = active;
    if (active) {
      this.clearDragMomentum();
      this.overview = null;
      this.transition = null;
      // Always acquire cleanly whenever entering follow mode or switching target spacecraft
      this.isAcquiringFollow = true;
      this.acquireElapsedSec = 0;
      this.hasLastFollowTarget = false;
      this.hasLatestFollowTarget = false;
      this.chaseTangentHint.set(0, 0, 0);
    } else {
      this.isAcquiringFollow = false;
      this.acquireElapsedSec = 0;
      this.hasLastFollowTarget = false;
      this.hasLatestFollowTarget = false;
      this.chaseTangentHint.set(0, 0, 0);
      if (wasFollowing) {
        // Smoothly return orbit pivot to Earth center without a Frame-1 minDistance jump
        const curDir =
          this.camera.position.lengthSq() > 1e-8
            ? this.camera.position.clone().normalize()
            : new THREE.Vector3(0, 0, 1);
        const curDist = Math.max(this.camera.position.length(), 1.5);
        this.flyToDirection(curDir, curDist, new THREE.Vector3(0, 0, 0), 0.9);
      }
    }
  }

  /** Glides back to the standard chase view of the satellite being followed. */
  public reframeFollow(): void {
    if (this.isFollowing) this.setFollowMode(true);
  }

  public flyToOverview(frame: Overview, initial = false): void {
    const { direction, distance, target = new THREE.Vector3() } = frame(this.camera.aspect);
    if (initial) {
      this.camera.position.copy(target).addScaledVector(direction, distance + 0.7);
      this.camera.lookAt(target);
    }
    this.flyToDirection(direction, distance, target, 1.5);
    this.overview = frame;
  }

  /** Refit only untouched presets. Shared links, manual zoom and inspections keep their framing. */
  public refitOverview(): void {
    const frame = this.overview;
    if (!frame) return;
    const { direction, distance, target } = frame(this.camera.aspect);
    this.flyToDirection(direction, distance, target, 0.45);
    this.overview = frame;
  }

  public flyToDirection(
    worldDirection: THREE.Vector3,
    distance: number,
    target = new THREE.Vector3(0, 0, 0),
    duration = 1.35,
  ): void {
    if (
      !isFiniteVec3(worldDirection) ||
      worldDirection.lengthSq() < 1e-12 ||
      !Number.isFinite(distance) ||
      !isFiniteVec3(target) ||
      !Number.isFinite(duration) ||
      duration <= 0
    ) {
      return;
    }

    this.clearDragMomentum();
    this.isFollowing = false;
    this.isAcquiringFollow = false;
    this.acquireElapsedSec = 0;
    this.hasLastFollowTarget = false;
    this.hasLatestFollowTarget = false;
    this.chaseTangentHint.set(0, 0, 0);

    this.overview = null;
    const startOffset = this.camera.position.clone().sub(this.controls.target);
    const startDist = Math.max(startOffset.length(), 0.01);
    const startDir =
      startOffset.lengthSq() > 1e-12 ? startOffset.normalize() : worldDirection.clone().normalize();
    const endDir = worldDirection.clone().normalize();
    const settledMinDist = orbitMinimum(target);

    this.transition = {
      startDir,
      endDir,
      startDist,
      endDist: THREE.MathUtils.clamp(distance, settledMinDist, this.controls.maxDistance),
      startTarget: this.controls.target.clone(),
      endTarget: target.clone(),
      elapsed: 0,
      duration,
    };
  }

  public update(dtSec: number, followTargetWorldPos?: THREE.Vector3 | null): void {
    const safeDt = Number.isFinite(dtSec) ? Math.max(0, dtSec) : 0;

    // Altitude-adaptive rotation & zoom sensitivity so low Earth orbit feels buttery smooth
    const distFromOrigin = this.camera.position.length();
    const altFactor = THREE.MathUtils.clamp((distFromOrigin - 1.0) / 2.2, 0.14, 1.0);
    this.controls.rotateSpeed = 0.16 + altFactor * 0.46;
    this.controls.zoomSpeed = 0.45 + altFactor * 0.55;

    if (this.isFollowing && followTargetWorldPos && isFiniteVec3(followTargetWorldPos)) {
      this.latestFollowTarget.copy(followTargetWorldPos);
      this.hasLatestFollowTarget = true;

      if (this.isAcquiringFollow) {
        this.acquireElapsedSec += safeDt;
        const acquired =
          stepCollisionSafeChaseAcquisition(
            this.camera.position,
            this.controls.target,
            followTargetWorldPos,
            safeDt,
            this.hasLastFollowTarget ? this.lastFollowTarget : null,
            this.chaseTangentHint,
          ) || this.acquireElapsedSec >= MAX_CHASE_ACQUISITION_SEC;

        if (acquired) {
          computeChaseCameraPosition(followTargetWorldPos, this.tmpVecA, this.chaseTangentHint);
          this.controls.target.copy(followTargetWorldPos);
          this.camera.position.copy(this.tmpVecA);
          this.isAcquiringFollow = false;
          this.acquireElapsedSec = 0;
        }
        this.lastFollowTarget.copy(followTargetWorldPos);
        this.hasLastFollowTarget = true;
      } else {
        // Co-rotate the user's relative orbit offset with the spacecraft's local vertical frame so
        // the camera never rotates into Earth after half an orbit.
        if (
          this.hasLastFollowTarget &&
          this.lastFollowTarget.lengthSq() > 1e-8 &&
          followTargetWorldPos.lengthSq() > 1e-8
        ) {
          this.tmpVecA.copy(this.lastFollowTarget).normalize();
          this.tmpVecB.copy(followTargetWorldPos).normalize();
          this.tmpVecC.subVectors(this.camera.position, this.controls.target);
          if (this.tmpVecA.dot(this.tmpVecB) < 1 - 1e-10) {
            this.tmpQuat.setFromUnitVectors(this.tmpVecA, this.tmpVecB);
            this.tmpVecC.applyQuaternion(this.tmpQuat);
          }
          this.controls.target.copy(followTargetWorldPos);
          this.camera.position.copy(followTargetWorldPos).add(this.tmpVecC);
        } else {
          this.controls.target.copy(followTargetWorldPos);
        }
        this.lastFollowTarget.copy(followTargetWorldPos);
        this.hasLastFollowTarget = true;
      }
      this.controls.minDistance = CHASE_MIN_DISTANCE;
      this.controls.update();
      // Guarantee camera never clips inside Earth while orbiting a low-Earth spacecraft
      this.enforceEarthClearance(HARD_EARTH_CLEARANCE_RADIUS);
      return;
    }

    // Keep minDistance flexible during pivot-return transitions so exiting chase never jumps on Frame 1
    this.controls.minDistance = this.transition ? CHASE_MIN_DISTANCE : orbitMinimum(this.controls.target);

    if (this.transition) {
      this.transition.elapsed += safeDt;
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
        this.controls.target.copy(this.transition.endTarget);
        this.transition = null;
        this.controls.minDistance = orbitMinimum(this.controls.target);
      }
    }

    this.controls.update();
    this.enforceEarthClearance(HARD_EARTH_CLEARANCE_RADIUS);
  }

  public dispose(): void {
    this.controls.dispose();
  }
}
