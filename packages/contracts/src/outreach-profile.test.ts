import { describe, expect, it } from 'vitest';
import {
  creatorProfileUpdateInput,
  formatCountryLabel,
  inferCreatorType,
  normalizeCountryCode,
} from './outreach.js';

describe('creator profile helpers', () => {
  it('normalizes and formats ISO-2 country codes', () => {
    expect(normalizeCountryCode(' us ')).toBe('US');
    expect(normalizeCountryCode('USA')).toBeNull();
    expect(formatCountryLabel('US')).toBe('美国 (US)');
    expect(formatCountryLabel('gb')).toBe('英国 (GB)');
    expect(formatCountryLabel(null)).toBe('未知国家');
  });

  it('infers creator types from channel and keyword signals', () => {
    expect(
      inferCreatorType({
        name: 'Blackwork Tattoo Artist Studio',
        keyword: 'tattoo ideas',
      }),
    ).toBe('纹身师');
    expect(
      inferCreatorType({
        name: 'Ink Review Daily',
        videoTitle: 'Best sleeve tattoo ideas 2026',
      }),
    ).toBe('纹身内容/测评');
    expect(
      inferCreatorType({
        name: 'Procreate Sketchbook',
        description: 'Digital art and illustration tutorials',
      }),
    ).toBe('艺术/插画');
    expect(
      inferCreatorType({
        name: 'AI Tool Reviewer',
        videoTitle: 'Midjourney and ChatGPT workflow',
      }),
    ).toBe('科技/AI工具');
    expect(inferCreatorType({ name: 'Random Channel 123' })).toBeNull();
  });

  it('validates profile updates and clears empty strings to null', () => {
    expect(
      creatorProfileUpdateInput.parse({ country: 'us', creatorType: '纹身师' }),
    ).toEqual({ country: 'US', creatorType: '纹身师' });
    expect(
      creatorProfileUpdateInput.parse({ country: '', creatorType: '' }),
    ).toEqual({ country: null, creatorType: null });
    expect(() => creatorProfileUpdateInput.parse({})).toThrow();
    expect(() =>
      creatorProfileUpdateInput.parse({ country: 'INVALID' }),
    ).toThrow();
  });
});
