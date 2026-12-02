import { describe, expect, it } from 'vitest';
import {
  computeBurstScore,
  computeCompositeScore,
  computeFollowsPerThousand,
  computeMedian,
  feedbackInput,
  formatZodError,
  studioPublicationInput,
  studioRuleDraftInput,
  validateTemplateTransition,
} from './index.js';

describe('social video studio domain rules', () => {
  it('enforces non-empty categories and non-zero weights on heat rules', () => {
    const emptyCats = studioRuleDraftInput.safeParse({
      product: 'MagicLight',
      weights: { search: 35, media: 25, social: 25, spread: 15 },
      categories: [],
    });
    expect(emptyCats.success).toBe(false);
    if (!emptyCats.success) {
      expect(formatZodError(emptyCats.error).fieldErrors.categories).toContain(
        '至少选择一个题材',
      );
    }

    const zeroWeights = studioRuleDraftInput.safeParse({
      product: 'MagicLight',
      weights: { search: 0, media: 0, social: 0, spread: 0 },
      categories: ['ai_tools'],
    });
    expect(zeroWeights.success).toBe(false);
  });

  it('computes composite and burst scores without fabricating missing metrics', () => {
    const partial = computeCompositeScore(
      { search: 80, media: null, social: 60, spread: null },
      { search: 35, media: 25, social: 25, spread: 15 },
    );
    expect(partial.observedMetrics).toBe(2);
    expect(partial.score).toBeGreaterThan(70);

    const empty = computeCompositeScore(
      { search: null, media: null, social: null, spread: null },
      { search: 35, media: 25, social: 25, spread: 15 },
    );
    expect(empty.score).toBeNull();

    const noPrev = computeBurstScore({
      previousValue: null,
      currentValue: 500,
      hoursElapsed: 3,
      newSourcesCount: 2,
      minDelta: 100,
      baselineFloor: 50,
    });
    expect(noPrev.eligible).toBe(false);
    expect(noPrev.score).toBeNull();

    const validBurst = computeBurstScore({
      previousValue: 100,
      currentValue: 450,
      hoursElapsed: 3,
      newSourcesCount: 2,
      minDelta: 100,
      baselineFloor: 50,
    });
    expect(validBurst.eligible).toBe(true);
    expect(validBurst.score).toBeGreaterThan(0);
  });

  it('prevents zero-view division and keeps unknown follows nullable', () => {
    expect(computeFollowsPerThousand(0, 10)).toBeNull();
    expect(computeFollowsPerThousand(1000, null)).toBeNull();
    expect(computeFollowsPerThousand(2000, 15)).toBe(7.5);
    expect(computeMedian([100, 500, 200])).toBe(200);
    expect(computeMedian([100, 200, 300, 400])).toBe(250);

    const httpPub = studioPublicationInput.safeParse({
      videoRevisionId: '11111111-1111-4111-8111-111111111111',
      platform: 'TikTok',
      account: '@demo',
      url: 'http://tiktok.com/@demo/video/1',
      publishedAt: '2026-12-01T12:00:00Z',
      windowHours: 24,
      views: 0,
      follows: null,
    });
    expect(httpPub.success).toBe(false);
  });

  it('enforces template status and auto-adopt guardrails', () => {
    expect(
      validateTemplateTransition({
        status: 'candidate',
        autoAdopt: true,
        ownSamples: 10,
        minSamples: 5,
      }).ok,
    ).toBe(false);
    expect(
      validateTemplateTransition({
        status: 'disabled',
        autoAdopt: true,
        ownSamples: 10,
        minSamples: 5,
      }).ok,
    ).toBe(false);
    expect(
      validateTemplateTransition({
        status: 'preferred',
        autoAdopt: true,
        ownSamples: 2,
        minSamples: 5,
      }).ok,
    ).toBe(false);
    expect(
      validateTemplateTransition({
        status: 'preferred',
        autoAdopt: true,
        ownSamples: 5,
        minSamples: 5,
      }).ok,
    ).toBe(true);
  });

  it('enforces workspace feedback text and screenshot constraints', () => {
    const ok = feedbackInput.safeParse({
      text: '视频库筛选体验清晰，希望增加按模板过滤。',
      page: '/studio/videos',
      images: [{ mimeType: 'image/png', dataBase64: 'AAAA', sizeBytes: 1024 }],
    });
    expect(ok.success).toBe(true);

    const tooMany = feedbackInput.safeParse({
      text: '截图太多测试',
      page: '/studio/videos',
      images: Array.from({ length: 4 }, () => ({
        mimeType: 'image/png',
        dataBase64: 'AAAA',
        sizeBytes: 1024,
      })),
    });
    expect(tooMany.success).toBe(false);
  });
});
