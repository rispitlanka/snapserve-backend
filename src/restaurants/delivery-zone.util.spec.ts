import { BadRequestException } from '@nestjs/common';
import {
  findInnermostZone,
  normalizeZonePoints,
  pointInPolygon,
} from './delivery-zone.util';

const outer = [
  { lat: 9.7, lng: 80.0 },
  { lat: 9.7, lng: 80.06 },
  { lat: 9.62, lng: 80.06 },
  { lat: 9.62, lng: 80.0 },
];

const inner = [
  { lat: 9.67, lng: 80.02 },
  { lat: 9.67, lng: 80.04 },
  { lat: 9.65, lng: 80.04 },
  { lat: 9.65, lng: 80.02 },
];

describe('delivery-zone.util', () => {
  it('accepts a closed A → B → C → A triangle', () => {
    const points = normalizeZonePoints(
      [
        { lat: 9.67, lng: 80.02 },
        { lat: 9.67, lng: 80.04 },
        { lat: 9.65, lng: 80.03 },
        { lat: 9.67, lng: 80.02 },
      ],
      { requireClosed: true },
    );
    expect(points).toHaveLength(3);
  });

  it('accepts a closed polygon with more than 4 corners', () => {
    const points = normalizeZonePoints(
      [
        { lat: 9.67, lng: 80.02 },
        { lat: 9.68, lng: 80.03 },
        { lat: 9.67, lng: 80.04 },
        { lat: 9.66, lng: 80.04 },
        { lat: 9.65, lng: 80.03 },
        { lat: 9.66, lng: 80.02 },
        { lat: 9.67, lng: 80.02 },
      ],
      { requireClosed: true },
    );
    expect(points).toHaveLength(6);
  });

  it('rejects an unclosed polygon when closing is required', () => {
    expect(() => normalizeZonePoints(inner, { requireClosed: true })).toThrow(
      BadRequestException,
    );
  });

  it('rejects points outside Sri Lanka', () => {
    expect(() =>
      normalizeZonePoints([
        { lat: 12, lng: 80 },
        { lat: 12, lng: 81 },
        { lat: 11, lng: 81 },
      ]),
    ).toThrow(BadRequestException);
  });

  it('picks the innermost nested zone', () => {
    const zones = [
      {
        id: 'outer',
        name: 'Outer',
        deliveryAmount: 400,
        points: outer,
      },
      {
        id: 'inner',
        name: 'Inner',
        deliveryAmount: 200,
        points: inner,
      },
    ];

    expect(findInnermostZone({ lat: 9.66, lng: 80.03 }, zones)?.id).toBe(
      'inner',
    );
    expect(findInnermostZone({ lat: 9.69, lng: 80.01 }, zones)?.id).toBe(
      'outer',
    );
    expect(findInnermostZone({ lat: 9.5, lng: 80.01 }, zones)).toBeNull();
    expect(pointInPolygon({ lat: 9.66, lng: 80.03 }, inner)).toBe(true);
  });
});
