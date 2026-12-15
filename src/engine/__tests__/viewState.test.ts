import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CameraController } from '@/engine/CameraController';
import { captureViewState, formatViewHash, parseViewHash, resolveViewState } from '@/engine/viewState';

describe('shared viewpoints', () => {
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
