import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BOAT, EARTH_RADIUS, LITERS_PER_GALLON, METERS_PER_NM, displayFuel,
  displaySpeed, distanceMeters, emptyDraft, estimate, greatCircle, isDraft, toKnots, toLiters,
} from './navigation';

describe('navigation estimates', () => {
  const tenMiles = [{ lng: 0, lat: 0 }, { lng: 10 * METERS_PER_NM / EARTH_RADIUS * 180 / Math.PI, lat: 0 }];
  it('calculates 10 NM, two hours, 20 L and 24 L including reserve', () => {
    const r = estimate(tenMiles, { ...DEFAULT_BOAT, speedKnots: 5, litersPerHour: 10 }, new Date('2026-12-25T23:00:00Z'));
    expect(r.meters).toBeCloseTo(18520, 6);
    expect(r.hours).toBeCloseTo(2);
    expect(r.liters).toBeCloseTo(20);
    expect(r.requiredLiters).toBeCloseTo(24);
    expect(r.arrival?.toISOString()).toBe('2026-12-26T01:00:00.000Z');
  });
  it('preserves physical values through unit switches', () => {
    expect(toKnots(displaySpeed(20, 'kmh'), 'kmh')).toBeCloseTo(20);
    expect(toLiters(displayFuel(10, 'gal'), 'gal')).toBeCloseTo(10);
    expect(toLiters(1, 'gal')).toBe(LITERS_PER_GALLON);
  });
  it('does not invent estimates for incomplete inputs', () => {
    expect(estimate(tenMiles, { ...DEFAULT_BOAT, speedKnots: 0 }, new Date()).hours).toBeNull();
    expect(estimate(tenMiles, DEFAULT_BOAT, new Date()).liters).toBeNull();
    expect(estimate([tenMiles[0]], DEFAULT_BOAT, new Date()).hours).toBeNull();
    expect(estimate(tenMiles, { ...DEFAULT_BOAT, litersPerHour: NaN }, new Date()).liters).toBeNull();
  });
  it('requires explicit confirmation for zero consumption and handles duplicates', () => {
    const b = { ...DEFAULT_BOAT, litersPerHour: 0 };
    expect(estimate(tenMiles, b, new Date()).liters).toBeNull();
    expect(estimate(tenMiles, { ...b, zeroConsumptionConfirmed: true }, new Date()).liters).toBe(0);
    expect(estimate([tenMiles[0], tenMiles[0]], { ...b, litersPerHour: 10 }, new Date()).hours).toBe(0);
  });
  it('uses the short path across the antimeridian and renders that same path', () => {
    const p = [{ lng: 179.9, lat: 0 }, { lng: -179.9, lat: 0 }];
    expect(distanceMeters(p[0], p[1])).toBeCloseTo(22239.016, 2);
    expect(greatCircle(p).at(-1)?.[0]).toBeCloseTo(180.1);
    const diagonal = greatCircle([{ lng: 0, lat: 60 }, { lng: 30, lat: 60 }]);
    expect(diagonal[Math.floor(diagonal.length / 2)][1]).toBeGreaterThan(60);
  });
  it('rejects corrupt persisted state', () => {
    expect(isDraft(emptyDraft())).toBe(true);
    expect(isDraft({ ...emptyDraft(), points: [{ lng: Infinity, lat: 0 }] })).toBe(false);
    expect(isDraft({ ...emptyDraft(), boat: { ...DEFAULT_BOAT, speedKnots: -1 } })).toBe(false);
    expect(isDraft({ ...emptyDraft(), departure: 'bad' })).toBe(false);
  });
});
