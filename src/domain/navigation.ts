export type Point = { lng: number; lat: number };
export type BoatType = 'motorboat' | 'sailboat';
export type SpeedUnit = 'kn' | 'kmh';
export type FuelUnit = 'l' | 'gal';
export type Boat = {
  type: BoatType;
  speedKnots: number | null;
  litersPerHour: number | null;
  reservePercent: number;
  zeroConsumptionConfirmed: boolean;
  speedUnit: SpeedUnit;
  fuelUnit: FuelUnit;
};
export type Draft = {
  version: 1;
  name: string;
  points: Point[];
  boat: Boat;
  departure: string | null;
};
export type SavedRoute = Draft & { id: string; savedAt: string };

export const METERS_PER_NM = 1852;
export const LITERS_PER_GALLON = 3.785411784;
export const EARTH_RADIUS = 6371008.8;
export const DEFAULT_BOAT: Boat = {
  type: 'motorboat', speedKnots: 20, litersPerHour: null, reservePercent: 20,
  zeroConsumptionConfirmed: false, speedUnit: 'kn', fuelUnit: 'l',
};
export const emptyDraft = (): Draft => ({
  version: 1, name: '', points: [], boat: { ...DEFAULT_BOAT }, departure: null,
});

export function isPoint(value: unknown): value is Point {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  return typeof p.lng === 'number' && Number.isFinite(p.lng) && Math.abs(p.lng) <= 180
    && typeof p.lat === 'number' && Number.isFinite(p.lat) && Math.abs(p.lat) <= 85.0511287;
}

export function isDraft(value: unknown): value is Draft {
  if (typeof value !== 'object' || value === null) return false;
  const d = value as Record<string, unknown>;
  if (d.version !== 1 || typeof d.name !== 'string' || d.name.length > 120
    || !Array.isArray(d.points) || !d.points.every(isPoint)
    || typeof d.boat !== 'object' || d.boat === null) return false;
  const b = d.boat as Record<string, unknown>;
  const optionalNumber = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
  return (b.type === 'motorboat' || b.type === 'sailboat')
    && optionalNumber(b.speedKnots) && (b.speedKnots === null || Number(b.speedKnots) > 0)
    && optionalNumber(b.litersPerHour)
    && typeof b.reservePercent === 'number' && Number.isFinite(b.reservePercent) && b.reservePercent >= 0
    && typeof b.zeroConsumptionConfirmed === 'boolean'
    && (b.speedUnit === 'kn' || b.speedUnit === 'kmh') && (b.fuelUnit === 'l' || b.fuelUnit === 'gal')
    && (d.departure === null || (typeof d.departure === 'string' && Number.isFinite(Date.parse(d.departure))));
}

export function distanceMeters(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const phi1 = a.lat * rad;
  const phi2 = b.lat * rad;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (((b.lng - a.lng + 540) % 360) - 180) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

export const routeDistance = (points: Point[]) =>
  points.slice(1).reduce((total, point, i) => total + distanceMeters(points[i], point), 0);

export function estimate(points: Point[], boat: Boat, departure: Date) {
  const meters = routeDistance(points);
  const hasRoute = points.length >= 2;
  const speed = boat.speedKnots;
  const hours = hasRoute && speed !== null && Number.isFinite(speed) && speed > 0
    ? meters / METERS_PER_NM / speed : null;
  const rate = boat.litersPerHour;
  const liters = hours !== null && rate !== null && Number.isFinite(rate) && rate >= 0
    && (rate > 0 || boat.zeroConsumptionConfirmed) ? hours * rate : null;
  const requiredLiters = liters !== null && Number.isFinite(boat.reservePercent) && boat.reservePercent >= 0
    ? liters * (1 + boat.reservePercent / 100) : null;
  const arrivalMs = hours !== null ? departure.getTime() + hours * 3600000 : NaN;
  const arrival = Number.isFinite(arrivalMs) && Math.abs(arrivalMs) <= 8.64e15 ? new Date(arrivalMs) : null;
  return { meters, hours, liters, requiredLiters, arrival, hasRoute };
}

export const displaySpeed = (knots: number, unit: SpeedUnit) => unit === 'kn' ? knots : knots * 1.852;
export const toKnots = (speed: number, unit: SpeedUnit) => unit === 'kn' ? speed : speed / 1.852;
export const displayFuel = (liters: number, unit: FuelUnit) => unit === 'l' ? liters : liters / LITERS_PER_GALLON;
export const toLiters = (amount: number, unit: FuelUnit) => unit === 'l' ? amount : amount * LITERS_PER_GALLON;

// Sample the same great-circle arcs used by the distance calculation.
export function greatCircle(points: Point[]): [number, number][] {
  if (points.length < 2) return points.map(p => [p.lng, p.lat]);
  const output: [number, number][] = [];
  let previousLng: number | undefined;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const rad = Math.PI / 180;
    const angular = distanceMeters(a, b) / EARTH_RADIUS;
    const steps = Math.max(1, Math.ceil(angular / (Math.PI / 180)));
    for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
      const t = j / steps;
      let lng: number;
      let lat: number;
      if (angular < 1e-10 || Math.abs(Math.sin(angular)) < 1e-10) {
        lng = a.lng + ((((b.lng - a.lng + 540) % 360) - 180) * t);
        lat = a.lat + (b.lat - a.lat) * t;
      } else {
        const u = Math.sin((1 - t) * angular) / Math.sin(angular);
        const v = Math.sin(t * angular) / Math.sin(angular);
        const x = u * Math.cos(a.lat * rad) * Math.cos(a.lng * rad) + v * Math.cos(b.lat * rad) * Math.cos(b.lng * rad);
        const y = u * Math.cos(a.lat * rad) * Math.sin(a.lng * rad) + v * Math.cos(b.lat * rad) * Math.sin(b.lng * rad);
        const z = u * Math.sin(a.lat * rad) + v * Math.sin(b.lat * rad);
        lng = Math.atan2(y, x) / rad;
        lat = Math.atan2(z, Math.hypot(x, y)) / rad;
      }
      if (previousLng !== undefined) {
        while (lng - previousLng > 180) lng -= 360;
        while (lng - previousLng < -180) lng += 360;
      }
      output.push([lng, lat]);
      previousLng = lng;
    }
  }
  return output;
}
