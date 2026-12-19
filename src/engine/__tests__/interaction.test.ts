import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  CameraController,
  computeChaseCameraPosition,
  PlaceFraming,
  slerpUnitDirections,
  stepCollisionSafeChaseAcquisition,
} from '@/engine/CameraController';
import { GLOBAL_LOCATIONS } from '@/data/locations';
import { LandmarkLayer } from '@/engine/LandmarkLayer';
import { latLonToVector3 } from '@/engine/math/geo';
import { intersectDisplacedEarth } from '@/engine/math/terrainRaycast';
import { computeShapedLandHeight } from '@/engine/TextureLoader';

describe('focused places on narrow screens', () => {
  const FRAME_SEC = 1 / 60;

  function phoneCamera(width: number, height: number) {
    const camera = new THREE.PerspectiveCamera(42, width / height);
    camera.position.set(0, 0, 1.72);
    camera.updateMatrixWorld();
    return camera;
  }

  /** The pin's position in screen pixels. */
  function pinOnScreen(camera: THREE.PerspectiveCamera, width: number, height: number) {
    const ndc = new THREE.Vector3(0, 0, 1).project(camera);
    return { x: (ndc.x + 1) * width / 2, y: (1 - ndc.y) * height / 2 };
  }

  it.each([
    { width: 375, height: 667, cardWidth: 351, cardHeight: 374, x: 187.5, y: 146.5 },
    { width: 667, height: 320, cardWidth: 336, cardHeight: 190, x: 501.5, y: 160 },
    { width: 800, height: 600, cardWidth: 372, cardHeight: 454, x: 586, y: 300 },
  ])('keeps the pin visible and pickable at $width × $height', ({ width, height, cardWidth, cardHeight, x, y }) => {
    const camera = phoneCamera(width, height);
    const original = camera.projectionMatrix.clone();
    const pin = new THREE.Vector3(0, 0, 1);
    const framing = new PlaceFraming(camera);
    framing.setCard(width, height, cardWidth, cardHeight, { instant: true });
    const ndc = pin.clone().project(camera);
    expect((ndc.x + 1) * width / 2).toBeCloseTo(x);
    expect((1 - ndc.y) * height / 2).toBeCloseTo(y);
    expect(camera.aspect).toBe(width / height);
    const picker = new THREE.Raycaster();
    picker.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
    expect(picker.ray.distanceToPoint(pin)).toBeCloseTo(0);
    framing.setCard(width, height, 0, 0, { instant: true });
    expect(camera.projectionMatrix.equals(original)).toBe(true);
    expect(camera.position.toArray()).toEqual([0, 0, 1.72]);
  });

  it('glides the pin above the bottom sheet a little each frame', () => {
    const camera = phoneCamera(390, 844);
    const framing = new PlaceFraming(camera);
    framing.setCard(390, 844, 366, 540);
    expect(pinOnScreen(camera, 390, 844).y).toBeCloseTo(422);

    const steps: number[] = [];
    let previous = 422;
    for (let elapsed = 0; elapsed < 0.25 - 1e-9; elapsed += FRAME_SEC) {
      framing.update(FRAME_SEC);
      const { y } = pinOnScreen(camera, 390, 844);
      steps.push(previous - y);
      previous = y;
    }
    expect(steps.length).toBeGreaterThan(10);
    for (const step of steps) {
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan(270 * 0.25);
    }
    expect(previous).toBeCloseTo(152);
    framing.update(FRAME_SEC);
    expect(pinOnScreen(camera, 390, 844).y).toBeCloseTo(152);
    expect(camera.aspect).toBe(390 / 844);
  });

  it('turns back from where it is when the card hides mid-glide', () => {
    const camera = phoneCamera(390, 844);
    const original = camera.projectionMatrix.clone();
    const framing = new PlaceFraming(camera);
    framing.setCard(390, 844, 366, 540);
    for (let frame = 0; frame < 6; frame++) framing.update(FRAME_SEC);
    const turnedAt = pinOnScreen(camera, 390, 844).y;
    expect(turnedAt).toBeLessThan(422);
    expect(turnedAt).toBeGreaterThan(152);

    framing.setCard(390, 844, 0, 0);
    expect(pinOnScreen(camera, 390, 844).y).toBeCloseTo(turnedAt);
    framing.update(FRAME_SEC);
    const firstStep = pinOnScreen(camera, 390, 844).y - turnedAt;
    expect(firstStep).toBeGreaterThan(0);
    expect(firstStep).toBeLessThan((422 - turnedAt) * 0.25);

    for (let frame = 0; frame < 15; frame++) framing.update(FRAME_SEC);
    expect(camera.view?.enabled).toBe(false);
    expect(camera.projectionMatrix.equals(original)).toBe(true);
  });

  it('keeps its share of the frame when the screen resizes mid-glide', () => {
    const camera = phoneCamera(390, 844);
    const framing = new PlaceFraming(camera);
    framing.setCard(390, 844, 366, 540);
    for (let frame = 0; frame < 6; frame++) framing.update(FRAME_SEC);
    const share = pinOnScreen(camera, 390, 844).y / 844;

    // As the engine's resize handler does.
    camera.aspect = 844 / 390;
    camera.updateProjectionMatrix();
    expect(pinOnScreen(camera, 844, 390).y / 390).toBeCloseTo(share);

    framing.update(FRAME_SEC);
    expect(camera.aspect).toBe(844 / 390);
    expect(pinOnScreen(camera, 844, 390).y / 390).toBeLessThan(share);
  });

  it('arrives on time however slowly frames come', () => {
    const camera = phoneCamera(390, 844);
    const framing = new PlaceFraming(camera);
    framing.setCard(390, 844, 366, 540);
    framing.update(0.2);
    expect(pinOnScreen(camera, 390, 844).y).toBeGreaterThan(152.5);
    framing.update(0.2);
    expect(pinOnScreen(camera, 390, 844).y).toBeCloseTo(152);

    framing.setCard(390, 844, 0, 0);
    framing.update(30);
    expect(camera.view?.enabled).toBe(false);
  });
});

describe('camera chase acquisition, displaced terrain picking & landmark alignment', () => {
  it('drops drag momentum when beginning a satellite chase and accepts subsequent gestures', () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 0, 3.5);
    const element = Object.assign(new EventTarget(), { style: {}, ownerDocument: new EventTarget() });
    const controller = new CameraController(camera, element as unknown as HTMLElement);
    controller.controls.rotateLeft(0.9);
    const satellite = new THREE.Vector3(1.07, 0, 0);
    controller.setFollowMode(true);
    for (let frame = 0; frame < 30; frame++) controller.update(0.12, satellite);
    const expected = computeChaseCameraPosition(satellite);
    expect(camera.position.distanceTo(expected)).toBeLessThan(1e-6);
    controller.controls.rotateLeft(0.5);
    controller.update(0.12, satellite);
    expect(camera.position.distanceTo(expected)).toBeGreaterThan(0.001);
    controller.dispose();
  });

  it('reframes the chase view on request, and only while following', () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 0, 3.5);
    const element = Object.assign(new EventTarget(), { style: {}, ownerDocument: new EventTarget() });
    const controller = new CameraController(camera, element as unknown as HTMLElement);
    const satellite = new THREE.Vector3(1.07, 0, 0);
    const chase = computeChaseCameraPosition(satellite);

    controller.reframeFollow();
    for (let frame = 0; frame < 30; frame++) controller.update(0.12, satellite);
    expect(camera.position.distanceTo(new THREE.Vector3(0, 0, 3.5))).toBeLessThan(1e-6);

    controller.setFollowMode(true);
    for (let frame = 0; frame < 30; frame++) controller.update(0.12, satellite);
    controller.controls.rotateLeft(0.5);
    for (let frame = 0; frame < 30; frame++) controller.update(0.12, satellite);
    expect(camera.position.distanceTo(chase)).toBeGreaterThan(0.001);

    controller.reframeFollow();
    for (let frame = 0; frame < 30; frame++) controller.update(0.12, satellite);
    expect(camera.position.distanceTo(chase)).toBeLessThan(1e-6);
    controller.dispose();
  });

  it('completes antipodal chase-camera acquisition cleanly without ever entering Earth', () => {
    const pausedSatellite = new THREE.Vector3(1.07, 0, 0);
    const cameraPos = new THREE.Vector3(-3.35, 0, 0);
    const controlsTarget = new THREE.Vector3(0, 0, 0);

    let acquired = false;
    let minRadiusSeen = Infinity;

    for (let step = 0; step < 180; step++) {
      acquired = stepCollisionSafeChaseAcquisition(
        cameraPos,
        controlsTarget,
        pausedSatellite,
        1 / 30,
      );
      minRadiusSeen = Math.min(minRadiusSeen, cameraPos.length());
      if (acquired) break;
    }

    expect(acquired).toBe(true);
    // Must never dip inside Earth (R = 1.0) or below orbital clearance floor
    expect(minRadiusSeen).toBeGreaterThanOrEqual(1.18 - 1e-6);
    expect(controlsTarget.distanceTo(pausedSatellite)).toBeLessThan(0.001);

    const desired = computeChaseCameraPosition(pausedSatellite);
    expect(cameraPos.distanceTo(desired)).toBeLessThan(0.001);

    // Near-antipodal fly-to (0°, 0°) -> (0°, 179.5°) must land on exact requested destination at t=1
    const from = latLonToVector3(0, 0, 1.0).normalize();
    const to = latLonToVector3(0, 179.5, 1.0).normalize();
    const end = slerpUnitDirections(from, to, 1.0);
    expect(end.distanceTo(to)).toBeLessThan(1e-5);
  });

  it('converges chase acquisition under 3600x fast LEO motion and avoids polar tangent flips', () => {
    const dt = 1 / 60;
    // LEO angular rate ~0.00113 rad/s -> at 3600x, ~4.07 rad/s (~0.068 rad/frame)
    const omegaRadPerSec = 4.07;
    const orbitRadius = 1.08;
    const cameraPos = new THREE.Vector3(-3.2, 0.5, 0.2);
    const controlsTarget = new THREE.Vector3(0, 0, 0);
    const tangentHint = new THREE.Vector3();

    let prevPos: THREE.Vector3 | null = null;
    let acquired = false;
    let minRadiusSeen = Infinity;

    for (let step = 0; step < 240; step++) {
      const theta = step * dt * omegaRadPerSec;
      const satPos = new THREE.Vector3(
        Math.cos(theta) * orbitRadius,
        Math.sin(theta) * orbitRadius,
        0,
      );
      acquired = stepCollisionSafeChaseAcquisition(
        cameraPos,
        controlsTarget,
        satPos,
        dt,
        prevPos,
        tangentHint,
      );
      minRadiusSeen = Math.min(minRadiusSeen, cameraPos.length());
      prevPos = satPos.clone();
      if (acquired) break;
    }

    expect(acquired).toBe(true);
    expect(minRadiusSeen).toBeGreaterThanOrEqual(1.18 - 1e-6);

    // Crossing the North Pole (radial.y -> 1.0) with parallel-transported tangentHint must stay continuous
    const polarTangent = new THREE.Vector3(0, 0, 1);
    const beforePole = computeChaseCameraPosition(
      new THREE.Vector3(0.05, 1.08, 0).normalize().multiplyScalar(1.08),
      new THREE.Vector3(),
      polarTangent,
    );
    const atPole = computeChaseCameraPosition(
      new THREE.Vector3(0.0, 1.08, 0),
      new THREE.Vector3(),
      polarTangent,
    );
    const afterPole = computeChaseCameraPosition(
      new THREE.Vector3(-0.05, 1.08, 0).normalize().multiplyScalar(1.08),
      new THREE.Vector3(),
      polarTangent,
    );
    expect(beforePole.distanceTo(atPole)).toBeLessThan(0.12);
    expect(atPole.distanceTo(afterPole)).toBeLessThan(0.12);
  });

  it('intersects raised terrain extending past the unit-sphere silhouette, oblique slopes, and interior-origin rays', () => {
    // Synthetic peak centered at (0°N, 0°E) -> local (+1, 0, 0)
    const samplePeak = (latDeg: number, lonDeg: number) => {
      const distDeg = Math.hypot(latDeg, lonDeg);
      return distDeg < 8 ? Math.max(0, 1 - distDeg / 8) : 0;
    };

    const dispScale = 0.032;

    // 1. Silhouette grazing ray passing at x = 1.015 along -Z (strictly misses R = 1.0 unit sphere!)
    const silhouetteOrigin = new THREE.Vector3(1.015, 0, 2.5);
    const silhouetteDir = new THREE.Vector3(0, 0, -1);

    const hitPeak = intersectDisplacedEarth(silhouetteOrigin, silhouetteDir, samplePeak, true, dispScale);
    expect(hitPeak).not.toBeNull();
    expect(hitPeak!.pointLocal.length()).toBeGreaterThan(1.01);
    expect(Math.abs(hitPeak!.lat)).toBeLessThan(2);

    // Same silhouette grazing ray over flat ocean (0 height) must return null
    const missOcean = intersectDisplacedEarth(silhouetteOrigin, silhouetteDir, () => 0, true, dispScale);
    expect(missOcean).toBeNull();

    // Same silhouette ray when terrainRelief is OFF must return null
    const missFlat = intersectDisplacedEarth(silhouetteOrigin, silhouetteDir, samplePeak, false, dispScale);
    expect(missFlat).toBeNull();

    // 2. Oblique ray aimed near the front of the displaced dome strikes closer than unit sphere
    const obliqueOrigin = new THREE.Vector3(2.2, 0.4, 0.4);
    const targetOnDome = new THREE.Vector3(1.028, 0, 0);
    const obliqueDir = targetOnDome.clone().sub(obliqueOrigin).normalize();

    const displacedHit = intersectDisplacedEarth(obliqueOrigin, obliqueDir, samplePeak, true, dispScale);
    const flatHit = intersectDisplacedEarth(obliqueOrigin, obliqueDir, samplePeak, false, dispScale);
    expect(displacedHit).not.toBeNull();
    expect(flatHit).not.toBeNull();
    expect(displacedHit!.distance).toBeLessThan(flatHit!.distance - 0.015);

    // 3. Ray originating inside the outer bounding shell (1.0 < r < 1 + dispScale) aimed at the peak still hits cleanly
    const insideShellOrigin = new THREE.Vector3(1.01, 0.05, 0.05);
    const insideShellDir = new THREE.Vector3(-0.6, -0.55, -0.55).normalize();
    const insideHit = intersectDisplacedEarth(insideShellOrigin, insideShellDir, samplePeak, true, dispScale);
    expect(insideHit).not.toBeNull();
    expect(insideHit!.distance).toBeGreaterThan(0);
  });

  it('anchors landmark beacons above displaced terrain and orients inspection pins in Earth-local space', () => {
    const tiltGroup = new THREE.Group();
    tiltGroup.rotation.x = -0.409; // 23.44° axial obliquity
    const spinGroup = new THREE.Group();
    spinGroup.rotation.y = 1.85; // Arbitrary sidereal rotation
    tiltGroup.add(spinGroup);

    const layer = new LandmarkLayer();
    spinGroup.add(layer.group);
    tiltGroup.updateMatrixWorld(true);

    // High-elevation mock (Everest at max raw elevation = 1.0 -> shapedHeight = 1.0)
    const highSampler = () => computeShapedLandHeight(1.0);
    layer.syncTerrainRelief(true, 0.028, highSampler);

    const index = GLOBAL_LOCATIONS.findIndex((loc) => loc.id === 'everest');
    expect(index).toBeGreaterThanOrEqual(0);
    const matrix = new THREE.Matrix4();
    layer.markers.getMatrixAt(index, matrix);
    // Must sit strictly above the displaced peak (1.0 + 0.028 = 1.028)
    expect(new THREE.Vector3().setFromMatrixPosition(matrix).length()).toBeGreaterThan(1.031);

    layer.syncTerrainRelief(false, 0.028, highSampler);
    layer.update(1, 3.35);
    layer.markers.getMatrixAt(index, matrix);
    const local = new THREE.Vector3().setFromMatrixPosition(matrix);
    expect(local.length()).toBeCloseTo(1.0048, 4);
    const world = local.clone().applyMatrix4(layer.group.matrixWorld).normalize();
    const ray = new THREE.Raycaster(world.clone().multiplyScalar(3), world.clone().negate());
    const camera = local.clone().setLength(3);
    expect(layer.pick(ray, camera, 2)?.id).toBe('everest');
    expect(layer.pick(ray, camera, 1)).toBeNull();
    layer.setLandmarksVisible(false);
    expect(layer.pick(ray, camera, 2)).toBeNull();

    // Inspection pin local +Z axis must align exactly with local outward radial normal
    // even under arbitrary parent sidereal rotation and axial tilt — including exact -Z (0°, 90°E)
    const testCoords: [number, number][] = [
      [27.9881, 86.925],
      [48.8566, 2.3522],
      [0, 90], // latLonToVector3(0, 90) === (0, 0, -1) antiparallel edge case
    ];
    const pinGroup = layer.group.children.find((c) => c instanceof THREE.Group)!;

    for (const [lat, lon] of testCoords) {
      layer.syncTerrainRelief(true, 0.028, highSampler);
      layer.setPin(lat, lon);
      expect(pinGroup.position.length()).toBeGreaterThan(1.029);

      const expectedNormal = latLonToVector3(lat, lon, 1.0).normalize();
      const pinLocalPlusZ = new THREE.Vector3(0, 0, 1).applyQuaternion(pinGroup.quaternion).normalize();
      expect(pinLocalPlusZ.dot(expectedNormal)).toBeGreaterThan(0.9999);
    }

    layer.dispose();
  });
});
