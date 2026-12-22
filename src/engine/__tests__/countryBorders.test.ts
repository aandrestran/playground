import { describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three';
import { boundaryVertices, CountryBorders } from '@/engine/CountryBorders';
import { vector3ToLatLon } from '@/engine/math/geo';
import { countryCodeFromName } from '@/data/countries';

describe('geographic boundaries', () => {
  it('takes short arcs at the date line without joining independent borders', () => {
    const points = boundaryVertices([[], [[0, 0]], [[179, 12], [-179, 12]], [[10, 20], [11, 21]]]);
    expect(points.length).toBeGreaterThan(6);
    expect(points.length % 2).toBe(0);
    for (let i = 0; i < points.length; i += 2) {
      expect(points[i].angleTo(points[i + 1])).toBeLessThan(0.009);
      expect(points[i].length()).toBeCloseTo(1);
    }
    expect(vector3ToLatLon(points[0]).lat).toBeCloseTo(12);
    expect(vector3ToLatLon(points[0]).lon).toBeCloseTo(179);
    expect(vector3ToLatLon(points.at(-1)!).lon).toBeCloseTo(11);
  });

  it('draws shared borders in one batch and follows relief without resampling on each change', () => {
    const sample = vi.fn(() => 0.5);
    const borders = new CountryBorders(sample);
    const geometry = borders.segments.geometry;
    const position = geometry.getAttribute('position');
    expect(position.count).toBeGreaterThan(1000);
    const point = () => new Vector3().fromBufferAttribute(position, 0);
    const flat = point();
    expect(flat.length()).toBeGreaterThan(1);
    borders.setDisplacement(0.04);
    expect(point().length() - flat.length()).toBeCloseTo(0.02);
    expect(point().angleTo(flat)).toBeLessThan(0.00001);
    borders.setDisplacement(0);
    expect(point().distanceTo(flat)).toBeCloseTo(0);
    expect(sample).toHaveBeenCalledTimes(position.count);
    const onDispose = vi.fn();
    geometry.addEventListener('dispose', onDispose);
    borders.segments.material.addEventListener('dispose', onDispose);
    borders.dispose();
    expect(onDispose).toHaveBeenCalledTimes(2);
  });

  it('recognises country names that providers prefix with an article', () => {
    expect(countryCodeFromName('The Bahamas')).toBe('BS');
    expect(countryCodeFromName('The Gambia')).toBe('GM');
    expect(countryCodeFromName('The Netherlands')).toBe('NL');
    expect(countryCodeFromName('The')).toBeNull();
  });
});
