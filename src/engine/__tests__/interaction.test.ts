import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  computeChaseCameraPosition,
  slerpUnitDirections,
  stepCollisionSafeChaseAcquisition,
} from '@/engine/CameraController';
import { LandmarkLayer } from '@/engine/LandmarkLayer';
import { latLonToVector3 } from '@/engine/math/geo';
import { intersectDisplacedEarth } from '@/engine/math/terrainRaycast';
import { computeShapedLandHeight } from '@/engine/TextureLoader';

describe('camera chase acquisition, displaced terrain picking & landmark alignment', () => {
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

  it('intersects raised terrain extending past the unit-sphere silhouette and oblique mountain slopes', () => {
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

    const everestMesh = layer.markerMeshes.find((m) => m.userData.locationId === 'everest');
    expect(everestMesh).toBeDefined();
    // Must sit strictly above the displaced peak (1.0 + 0.028 = 1.028)
    expect(everestMesh!.position.length()).toBeGreaterThan(1.031);

    // Disabling terrain relief brings beacon back to unit-sphere clearance
    layer.syncTerrainRelief(false, 0.028, highSampler);
    expect(everestMesh!.position.length()).toBeCloseTo(1.0048, 4);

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
