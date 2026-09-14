import { BadRequestException } from '@nestjs/common';
import {
  parseUpdateRestaurantFromBody,
  parseUpdateRestaurantProfileFromBody,
} from './restaurant-form.util';

describe('restaurant-form.util update parsers', () => {
  it('parses multipart data JSON for profile updates and ignores extras', () => {
    const dto = parseUpdateRestaurantProfileFromBody({
      data: JSON.stringify({
        displayName: 'Jaffna Kitchen',
        logoUrl: 'https://cdn.example.com/logo.png',
        id: 'should-be-ignored',
        restaurantType: 'RESTAURANT',
        deliveryEnabled: true,
      }),
    });

    expect(dto.displayName).toBe('Jaffna Kitchen');
    expect(dto.logoUrl).toBe('https://cdn.example.com/logo.png');
    expect((dto as Record<string, unknown>).id).toBeUndefined();
    expect((dto as Record<string, unknown>).restaurantType).toBeUndefined();
  });

  it('parses plain JSON profile body', () => {
    const dto = parseUpdateRestaurantProfileFromBody({
      city: 'Jaffna',
      brandColor: '#ff0000',
    });
    expect(dto.city).toBe('Jaffna');
    expect(dto.brandColor).toBe('#ff0000');
  });

  it('parses multipart data JSON for super-admin updates', () => {
    const dto = parseUpdateRestaurantFromBody({
      data: JSON.stringify({
        displayName: 'Updated',
        restaurantType: 'CASUAL_DINING',
        isActive: false,
      }),
    });
    expect(dto.displayName).toBe('Updated');
    expect(dto.restaurantType).toBe('CASUAL_DINING');
    expect(dto.isActive).toBe(false);
  });

  it('rejects invalid profile logoUrl', () => {
    expect(() =>
      parseUpdateRestaurantProfileFromBody({
        data: JSON.stringify({ logoUrl: 'not-a-url' }),
      }),
    ).toThrow(BadRequestException);
  });
});
