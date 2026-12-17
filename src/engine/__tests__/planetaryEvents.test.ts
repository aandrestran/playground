import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  degreesToCompass,
  initialBearingDeg,
  latLonToVector3,
  slerpGreatCirclePoints,
} from '@/engine/math/geo';
import { MeasurementLayer } from '@/engine/MeasurementLayer';
import { PlanetaryEventsLayer } from '@/engine/PlanetaryEventsLayer';
import { parseEonetEvents, parseUsgsQuakes } from '../../../api/_lib/planetaryEventsCore';
import { classifyMagnitudeTier } from '@/services/planetaryEventsService';
import { describeWmoWeatherCode } from '@/services/weatherService';

describe('Planetary events & weather parsing', () => {
  it('parses and sorts USGS GeoJSON earthquakes while filtering invalid entries', () => {
    const parsed = parseUsgsQuakes({
      features: [
        {
          id: 'eq-small',
          properties: { mag: 3.2, place: '12 km E of Hilo, Hawaii', time: 1700000000000, tsunami: 0, url: 'https://earthquake.usgs.gov/earthquakes/eventpage/eq-small' },
          geometry: { type: 'Point', coordinates: [-154.9, 19.7, 14.3] },
        },
        {
          id: 'eq-invalid',
          properties: { mag: 4.5, place: 'Out of bounds', time: 1700000000000 },
          geometry: { type: 'Point', coordinates: [10, 95, 10] },
        },
        {
          id: 'eq-major',
          properties: { mag: 6.1, place: 'Offshore Honshu, Japan', time: 1700000050000, tsunami: 1, url: 'https://earthquake.usgs.gov/earthquakes/eventpage/eq-major' },
          geometry: { type: 'Point', coordinates: [142.4, 38.2, 32.8] },
        },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed).toHaveLength(2);
    expect(parsed![0].id).toBe('eq-major');
    expect(parsed![0].mag).toBe(6.1);
    expect(parsed![0].tsunami).toBe(true);
    expect(parsed![1].id).toBe('eq-small');
    expect(classifyMagnitudeTier(6.1)).toBe('strong');
    expect(classifyMagnitudeTier(4.4)).toBe('moderate');
    expect(classifyMagnitudeTier(2.8)).toBe('minor');
  });

  it('parses NASA EONET Point and Polygon events using latest geometry and centroid', () => {
    const parsed = parseEonetEvents({
      events: [
        {
          id: 'EONET_1',
          title: 'Mount Etna Volcano',
          categories: [{ id: 'volcanoes' }],
          sources: [{ url: 'https://volcano.si.edu/volcano.cfm?vn=211060' }],
          geometry: [
            { date: '2026-12-01T00:00:00Z', type: 'Point', coordinates: [14.9, 37.7] },
            { date: '2026-12-13T12:00:00Z', type: 'Point', coordinates: [15.0, 37.75] },
          ],
        },
        {
          id: 'EONET_2',
          title: 'Regional Wildfire Perimeter',
          categories: [{ id: 'wildfires' }],
          sources: [{ url: 'javascript:alert(1)' }],
          geometry: [
            {
              date: '2026-12-13T15:00:00Z',
              type: 'Polygon',
              // RFC 7946 closed ring repeats first vertex at the end; centroid must stay unbiased at (39, -119)
              coordinates: [[[-120, 38], [-118, 38], [-118, 40], [-120, 40], [-120, 38]]],
            },
          ],
        },
        {
          id: 'EONET_DATE_LINE',
          title: 'Antimeridian Sea Ice',
          categories: [{ id: 'seaLakeIce' }],
          geometry: [
            {
              date: '2026-12-13T16:00:00Z',
              type: 'Polygon',
              coordinates: [[[179, -65], [-179, -65], [-179, -63], [179, -63], [179, -65]]],
            },
          ],
        },
        {
          id: 'EONET_SKIP',
          title: 'Unsupported Dust Event',
          categories: [{ id: 'dustHaze' }],
          geometry: [{ date: '2026-12-13T12:00:00Z', type: 'Point', coordinates: [10, 20] }],
        },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed).toHaveLength(3);
    expect(parsed![0]).toMatchObject({
      id: 'EONET_1',
      category: 'volcanoes',
      lat: 37.75,
      lon: 15,
    });
    expect(parsed![1]).toMatchObject({
      id: 'EONET_2',
      category: 'wildfires',
      sourceUrl: 'https://eonet.gsfc.nasa.gov/',
    });
    expect(parsed![1].lat).toBeCloseTo(39, 3);
    expect(parsed![1].lon).toBeCloseTo(-119, 3);
    expect(parsed![2].id).toBe('EONET_DATE_LINE');
    expect(Math.abs(parsed![2].lon)).toBeGreaterThan(178);
    expect(parsed![2].lat).toBeCloseTo(-64, 1);
  });

  it('decodes WMO weather interpretation codes cleanly', () => {
    expect(describeWmoWeatherCode(0)).toBe('Clear Sky');
    expect(describeWmoWeatherCode(63)).toBe('Moderate Rain');
    expect(describeWmoWeatherCode(95)).toBe('Thunderstorm');
    // A code outside the WMO table, or no code, names no condition.
    expect(describeWmoWeatherCode(999)).toBeNull();
    expect(describeWmoWeatherCode(null)).toBeNull();
  });
});

describe('Geodesic bearings and 3D great-circle arcs', () => {
  it('computes accurate forward azimuths and compass points', () => {
    // New York (40.71, -74.01) -> London (51.51, -0.13) starts ~51° NE
    const bearing = initialBearingDeg(40.71, -74.01, 51.51, -0.13);
    expect(bearing).toBeGreaterThan(48);
    expect(bearing).toBeLessThan(55);
    expect(degreesToCompass(bearing)).toBe('NE');
    expect(degreesToCompass(0)).toBe('N');
    expect(degreesToCompass(270)).toBe('W');
  });

  it('generates elevated finite slerp points including exact, near-antipodal, and short-arc pairs', () => {
    const antipodal = slerpGreatCirclePoints(0, 0, 0, 180, 64, 1.01);
    expect(antipodal).toHaveLength(65);
    for (const p of antipodal) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(Number.isFinite(p.z)).toBe(true);
    }
    expect(antipodal[32].length()).toBeGreaterThan(1.1);

    // Near-antipodal (0°, 0°) -> (0°, 179.5°) must go eastward (~89.75° E) and land on (0°, 179.5°)
    const nearAnti = slerpGreatCirclePoints(0, 0, 0, 179.5, 64, 1.01, 1.004, 1.004);
    const midDir = nearAnti[32].clone().normalize();
    const endDir = nearAnti[64].clone().normalize();
    const expectedEnd = latLonToVector3(0, 179.5, 1.0).normalize();
    // Eastward midpoint has negative Z in Earth-local coords (+90°E = -Z)
    expect(midDir.z).toBeLessThan(-0.99);
    expect(endDir.distanceTo(expectedEnd)).toBeLessThan(1e-5);
    expect(nearAnti[0].length()).toBeCloseTo(1.004, 5);
    expect(nearAnti[64].length()).toBeCloseTo(1.004, 5);

    // Very short arc (omega < 1e-4 rad) must interpolate cleanly between distinct endpoints without snapping to start
    const shortArc = slerpGreatCirclePoints(35.0, 139.0, 35.002, 139.002, 16, 1.01, 1.005, 1.012);
    const shortEndExpected = latLonToVector3(35.002, 139.002, 1.012);
    expect(shortArc[0].length()).toBeCloseTo(1.005, 5);
    expect(shortArc[16].distanceTo(shortEndExpected)).toBeLessThan(1e-6);
  });
});

describe('PlanetaryEventsLayer & MeasurementLayer 3D local anchoring', () => {
  it('anchors event markers above displaced terrain with Earth-local tangent orientation and respects visibility', () => {
    const earthSpin = new THREE.Group();
    earthSpin.rotation.y = 1.4;
    earthSpin.rotation.x = -0.4;
    const layer = new PlanetaryEventsLayer();
    earthSpin.add(layer.group);

    layer.syncTerrainRelief(true, 0.03, () => 0.8);
    layer.setData(
      [
        {
          id: 'eq-1',
          mag: 5.8,
          depthKm: 20,
          lat: 27.98,
          lon: 86.92,
          place: 'Himalaya Test Quake',
          timeMs: Date.now(),
          tsunami: false,
          url: 'https://earthquake.usgs.gov/',
        },
      ],
      [
        {
          id: 'fire-1',
          category: 'wildfires',
          title: 'Test Fire',
          lat: 34,
          lon: -118,
          dateIso: '2026-12-13T00:00:00Z',
          sourceUrl: 'https://eonet.gsfc.nasa.gov/',
        },
      ],
    );

    // Wildfires default OFF, earthquakes ON -> only 1 visible hit mesh
    const hitMeshesDefault = layer.getVisibleHitMeshes();
    expect(hitMeshesDefault).toHaveLength(1);

    const quakeRoot = hitMeshesDefault[0].parent!;
    const expectedDir = latLonToVector3(27.98, 86.92, 1.0).normalize();
    // Radius = 1.0 + 0.8 * 0.03 + 0.0056 = 1.0296
    expect(quakeRoot.position.length()).toBeCloseTo(1.0296, 4);
    const localZ = new THREE.Vector3(0, 0, 1).applyQuaternion(quakeRoot.quaternion);
    expect(localZ.dot(expectedDir)).toBeGreaterThan(0.9999);

    // Turning wildfires ON exposes both hit meshes
    layer.setVisibility({ earthquakes: true, naturalEvents: true, wildfires: true });
    expect(layer.getVisibleHitMeshes()).toHaveLength(2);

    layer.dispose();
  });

  it('computes accurate NYC -> Tokyo measurement telemetry using ISS ground-track speed and returns cloned snapshots', () => {
    const measurement = new MeasurementLayer();
    measurement.syncTerrainRelief(true, 0.02, () => 0.5);
    measurement.setStart({ lat: 40.7128, lon: -74.006, label: 'New York' });
    expect(measurement.getTelemetry()?.end).toBeNull();

    measurement.setEnd({ lat: 35.6762, lon: 139.6503, label: 'Tokyo' });
    const tel = measurement.getTelemetry();
    expect(tel).not.toBeNull();
    // Great-circle NYC -> Tokyo is ~10,840 km
    expect(tel!.distanceKm).toBeGreaterThan(10700);
    expect(tel!.distanceKm).toBeLessThan(11000);
    expect(tel!.jetFlightHours).toBeGreaterThan(12);
    // ISS ground-track speed ≈ 7.19 km/s -> ~25.1 min for ~10,840 km
    expect(tel!.issTransitMin).toBeGreaterThan(24.5);
    expect(tel!.issTransitMin).toBeLessThan(26.0);
    expect(tel!.bearingCompass).toBe('NNW');

    // Mutating returned snapshot must not corrupt internal MeasurementLayer state
    tel!.start.lat = 0;
    tel!.end!.lon = 0;
    const tel2 = measurement.getTelemetry();
    expect(tel2!.start.lat).toBeCloseTo(40.7128, 4);
    expect(tel2!.end!.lon).toBeCloseTo(139.6503, 4);

    measurement.dispose();
  });
});
