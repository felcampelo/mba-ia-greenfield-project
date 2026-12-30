import { generatePublicId } from './public-id.util';

describe('generatePublicId', () => {
  it('should return 11 URL-safe characters', () => {
    for (let i = 0; i < 1000; i++) {
      expect(generatePublicId()).toMatch(/^[A-Za-z0-9_-]{11}$/);
    }
  });

  it('should not repeat ids', () => {
    const ids = Array.from({ length: 10_000 }, generatePublicId);

    expect(new Set(ids).size).toBe(ids.length);
  });
});
