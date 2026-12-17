import { Frustum, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CameraController, earthMoonFrame, orbitalDistance } from '@/engine/CameraController';
import { captureViewState, formatViewHash, parseViewHash, resolveViewState } from '@/engine/viewState';

describe('overview framing', () => {
  it.each([320 / 568, 390 / 844, 1, 1.25, 1.6, 2.2])('keeps the full spheres onscreen at aspect %s', (aspect) => {
    const camera = new PerspectiveCamera(40, aspect, 0.015, 420);
    const fits = (center: Vector3, radius: number) => {
      camera.updateMatrixWorld();
      const frustum = new Frustum().setFromProjectionMatrix(
        new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
      for (const plane of frustum.planes) expect(plane.distanceToPoint(center)).toBeGreaterThan(radius);
    };
    camera.position.z = orbitalDistance(aspect);
    fits(new Vector3(), 1.05);
    for (const y of [-0.5, -0.08, 0, 0.08, 0.5]) {
      const moon = new Vector3(Math.sqrt(1 - y * y), y, 0);
      const frame = earthMoonFrame(moon, new Vector3(0, 0, 1), aspect);
      camera.position.copy(frame.target).addScaledVector(frame.direction, frame.distance);
      camera.lookAt(frame.target);
      fits(new Vector3(), 1.05);
      fits(moon.multiplyScalar(9.5), 0.273);
    }
  });

  it('adapts to orientation changes until the user takes control', () => {
    const camera = new PerspectiveCamera(40, 1.6);
    const element = Object.assign(new EventTarget(), { style: {}, ownerDocument: new EventTarget() });
    const controller = new CameraController(camera, element as unknown as HTMLElement);
    controller.flyToOverview((aspect) => ({ direction: new Vector3(0, 0, 1), distance: orbitalDistance(aspect) }), true);
    controller.update(2);
    expect(camera.position.length()).toBeCloseTo(3.35);
    camera.aspect = 390 / 844;
    controller.refitOverview();
    controller.update(1);
    expect(camera.position.length()).toBeCloseTo(orbitalDistance(camera.aspect));
    controller.controls.dispatchEvent({ type: 'start' });
    camera.position.setLength(1.9);
    camera.aspect = 1.6;
    controller.refitOverview();
    controller.update(1);
    expect(camera.position.length()).toBeCloseTo(1.9);
    controller.dispose();
  });
});

describe('shared viewpoints', () => {
  it.each([1 / 60, 0.12])('stops old drag momentum when flying to a place with %s second frames', (dt) => {
    const camera = new PerspectiveCamera();
    camera.position.set(0, 0, 3.5);
    const element = Object.assign(new EventTarget(), { style: {}, ownerDocument: new EventTarget() });
    const controller = new CameraController(camera, element as unknown as HTMLElement);
    controller.controls.rotateLeft(0.6);
    controller.controls.rotateUp(0.25);
    const release = camera.position.clone();
    controller.update(dt);
    // Normal gestures still glide after release.
    expect(camera.position.distanceTo(release)).toBeGreaterThan(0.001);

    const start = camera.position.clone();
    const destination = new Vector3(0.4, 0.1, -0.9).normalize();
    controller.flyToDirection(destination, 1.72);
    expect(camera.position.distanceTo(start)).toBeLessThan(1e-8);
    for (let i = 0; i < Math.ceil(1.35 / dt); i++) controller.update(dt);
    const expected = destination.multiplyScalar(1.72);
    expect(camera.position.distanceTo(expected)).toBeLessThan(1e-8);
    for (let i = 0; i < 40; i++) controller.update(dt);
    expect(camera.position.distanceTo(expected)).toBeLessThan(1e-8);
    controller.dispose();
  });

  it.each([
    ['Earth–Moon', new Vector3(12, 1.4, 2), new Vector3(0, 0, 4.4)],
    ['satellite chase', new Vector3(1.37, 0, 0.36), new Vector3(1.07, 0, 0)],
    ['orbit', new Vector3(-1.3, 1.45, 0.4), new Vector3()],
  ] as const)('preserves %s framing through a link, a change in sidereal time and a settled flight', (_, position, target) => {
    const initial = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.4);
    const spin = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.9);
    const hash = formatViewHash(captureViewState(position, target, initial));
    const view = parseViewHash(hash)!;
    const restored = resolveViewState(view, spin.clone().multiply(initial));
    const camera = new PerspectiveCamera();
    camera.position.set(0, 0, 3.5);
    const element = Object.assign(new EventTarget(), { style: {}, ownerDocument: new EventTarget() });
    const controller = new CameraController(camera, element as unknown as HTMLElement);
    controller.flyToDirection(restored.direction, restored.distance, restored.target);
    for (let frame = 0; frame < 120; frame++) controller.update(1 / 60);
    expect(controller.controls.target.distanceTo(target.clone().applyQuaternion(spin))).toBeLessThan(1e-5);
    expect(camera.position.distanceTo(position.clone().applyQuaternion(spin))).toBeLessThan(1e-5);
    controller.dispose();
  });

  it('supports legacy links and ignores malformed or excessive pivots', () => {
    expect(parseViewHash('#lat=0&lon=-100&alt=8000')).toEqual({ lat: 0, lon: -100, altKm: 8000 });
    expect(parseViewHash('#lat=100&lon=0')).toBeNull();
    for (const raw of ['1,2', '0,,0', '0,1,NaN', '1,2,3,4', '0,0,200']) {
      expect(parseViewHash('#lat=0&lon=0&target=' + raw)?.target).toBeUndefined();
    }
  });
});
