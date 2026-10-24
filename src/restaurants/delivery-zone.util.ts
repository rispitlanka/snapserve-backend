import { BadRequestException } from '@nestjs/common';

export type LatLng = {
  lat: number;
  lng: number;
};

const SRI_LANKA_LAT_MIN = 5.7;
const SRI_LANKA_LAT_MAX = 10.0;
const SRI_LANKA_LNG_MIN = 79.4;
const SRI_LANKA_LNG_MAX = 82.1;
const COORD_EPSILON = 1e-7;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function pointsEqual(a: LatLng, b: LatLng): boolean {
  return (
    Math.abs(a.lat - b.lat) < COORD_EPSILON &&
    Math.abs(a.lng - b.lng) < COORD_EPSILON
  );
}

function assertSriLankaPoint(point: LatLng, label: string): void {
  if (
    point.lat < SRI_LANKA_LAT_MIN ||
    point.lat > SRI_LANKA_LAT_MAX ||
    point.lng < SRI_LANKA_LNG_MIN ||
    point.lng > SRI_LANKA_LNG_MAX
  ) {
    throw new BadRequestException(
      `${label} must be inside Sri Lanka (lat ${SRI_LANKA_LAT_MIN}–${SRI_LANKA_LAT_MAX}, lng ${SRI_LANKA_LNG_MIN}–${SRI_LANKA_LNG_MAX}).`,
    );
  }
}

export function parseLatLng(raw: unknown, label = 'Coordinate'): LatLng {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException(`${label} must be { lat, lng }.`);
  }
  const record = raw as Record<string, unknown>;
  const lat = Number(record.lat);
  const lng = Number(record.lng);
  if (!isFiniteNumber(lat) || !isFiniteNumber(lng)) {
    throw new BadRequestException(`${label} must include numeric lat and lng.`);
  }
  return { lat, lng };
}

export function normalizeZonePoints(
  rawPoints: unknown,
  options: { requireClosed?: boolean } = {},
): LatLng[] {
  const requireClosed = options.requireClosed ?? false;
  if (!Array.isArray(rawPoints) || rawPoints.length < 3) {
    throw new BadRequestException(
      'A delivery zone needs at least 3 points and must close back to the start (A → B → … → A).',
    );
  }

  const parsed = rawPoints.map((point, index) =>
    parseLatLng(point, `Point ${index + 1}`),
  );
  const first = parsed[0];
  const last = parsed[parsed.length - 1];
  const closed = pointsEqual(first, last);

  if (requireClosed && !closed) {
    throw new BadRequestException(
      'A delivery zone must close by repeating the starting point as the last point.',
    );
  }

  const unique = closed ? parsed.slice(0, -1) : parsed;

  if (unique.length < 3) {
    throw new BadRequestException(
      'A delivery zone must have at least 3 unique corners and close back to the start.',
    );
  }

  unique.forEach((point, index) => {
    assertSriLankaPoint(point, `Point ${index + 1}`);
  });

  for (let i = 1; i < unique.length; i += 1) {
    if (pointsEqual(unique[i], unique[i - 1])) {
      throw new BadRequestException(
        'Consecutive zone points cannot be the same location.',
      );
    }
  }

  return unique;
}

export function polygonArea(points: LatLng[]): number {
  if (points.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    area += current.lng * next.lat - next.lng * current.lat;
  }
  return Math.abs(area) / 2;
}

export function pointInPolygon(point: LatLng, ring: LatLng[]): boolean {
  if (ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i].lng;
    const yi = ring[i].lat;
    const xj = ring[j].lng;
    const yj = ring[j].lat;
    const intersects =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export type ZoneMatchInput = {
  id: string;
  name: string;
  deliveryAmount: { toString(): string } | number;
  points: unknown;
};

export function findInnermostZone<T extends ZoneMatchInput>(
  point: LatLng,
  zones: T[],
): T | null {
  const matches = zones
    .map((zone) => {
      const ring = normalizeStoredZonePoints(zone.points);
      return {
        zone,
        area: polygonArea(ring),
        inside: pointInPolygon(point, ring),
      };
    })
    .filter((entry) => entry.inside);

  if (matches.length === 0) return null;
  matches.sort((a, b) => a.area - b.area);
  return matches[0].zone;
}

export function normalizeStoredZonePoints(rawPoints: unknown): LatLng[] {
  if (!Array.isArray(rawPoints)) return [];
  try {
    return normalizeZonePoints(rawPoints);
  } catch {
    return [];
  }
}

export function assertRestaurantPin(lat?: number | null, lng?: number | null) {
  if (lat == null && lng == null) return;
  if (lat == null || lng == null) {
    throw new BadRequestException(
      'Restaurant map pin requires both deliveryLat and deliveryLng.',
    );
  }
  assertSriLankaPoint({ lat, lng }, 'Restaurant map pin');
}

export function formatDeliveryZone(zone: {
  id: string;
  name: string;
  deliveryAmount: { toString(): string } | number;
  points: unknown;
  createdAt?: Date;
  updatedAt?: Date;
}) {
  return {
    id: zone.id,
    name: zone.name,
    deliveryAmount: Number(zone.deliveryAmount.toString()),
    points: normalizeStoredZonePoints(zone.points),
    ...(zone.createdAt ? { createdAt: zone.createdAt } : {}),
    ...(zone.updatedAt ? { updatedAt: zone.updatedAt } : {}),
  };
}
