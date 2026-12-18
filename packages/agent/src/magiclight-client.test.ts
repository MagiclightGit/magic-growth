import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MagicLightApiError,
  MagicLightAuthError,
  createMagicLightClone,
  getMagicLightUserInfo,
  normalizeMagicLightBaseUrl,
  refreshMagicLightToken,
  runCloneQualityChecks,
} from './magiclight-client.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('MagicLightClient', () => {
  it('checks the selected revision without claiming its missing asset snapshot was verified', () => {
    const input = {
      outputVideoUrl: 'https://example.com/v2.mp4',
      durationSec: 10,
      analysisResult: null,
      archivedSegments: [{ visualCue: 'opening' }],
    };
    const report = runCloneQualityChecks(input);
    expect(report.passed).toBe(true);
    expect(report.checks.find((c) => c.key === 'product_assets')?.passed).toBe(
      false,
    );
    expect(
      runCloneQualityChecks({ ...input, archivedSegments: [] }).passed,
    ).toBe(false);
    expect(
      runCloneQualityChecks({
        ...input,
        archivedSegments: [{ visualCue: ' ' }],
      }).passed,
    ).toBe(false);
    expect(runCloneQualityChecks({ ...input, durationSec: null }).passed).toBe(
      false,
    );
  });
  it('normalizes base URLs with trailing slash or /api suffix', () => {
    expect(normalizeMagicLightBaseUrl('https://magiclight.ai/')).toBe(
      'https://magiclight.ai',
    );
    expect(normalizeMagicLightBaseUrl('https://magiclight.ai/api/')).toBe(
      'https://magiclight.ai',
    );
  });

  it('refreshes and rotates refreshToken via /api/user/refresh-token', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      Response.json({
        code: 200,
        isOk: true,
        data: {
          accessToken: 'new-access-jwt',
          refreshToken: 'rotated-refresh-token',
          expiresIn: 7200,
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const bundle = await refreshMagicLightToken(
      'https://magiclight.ai/',
      'old-refresh-token',
    );
    expect(bundle.accessToken).toBe('new-access-jwt');
    expect(bundle.refreshToken).toBe('rotated-refresh-token');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://magiclight.ai/api/user/refresh-token',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ token: 'old-refresh-token' }),
      }),
    );
  });

  it('throws MagicLightAuthError on 401 responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 })),
    );
    await expect(
      getMagicLightUserInfo('https://magiclight.ai', 'expired-token'),
    ).rejects.toBeInstanceOf(MagicLightAuthError);
  });

  it('maps MagicLight business error codes to clear Chinese errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        Response.json({
          code: 500,
          isOk: false,
          msg: 'video_clone_member_required',
        }),
      ),
    );
    await expect(
      createMagicLightClone('https://magiclight.ai', 'valid-token', {
        sourceVideoUrl:
          'https://cdn2-static.magiclight.ai/video-clone/demo.mp4',
        trimStartSec: 0,
        trimEndSec: 10,
        language: 'en',
        productName: 'MagicTattoo',
        sellingPoints: ['AI Tattoo'],
        requirements: '',
        productImages: [],
      }),
    ).rejects.toThrow(/VIP 会员/);
  });

  it('throws MagicLightApiError on network failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValueOnce(new Error('ECONNREFUSED')),
    );
    await expect(
      getMagicLightUserInfo('https://magiclight.ai', 'token'),
    ).rejects.toBeInstanceOf(MagicLightApiError);
  });

  it('runs deterministic clone quality checks', () => {
    const report = runCloneQualityChecks({
      outputVideoUrl: 'https://cdn2-static.magiclight.ai/out/demo.mp4',
      durationSec: 10,
      analysisResult: {
        overview: {
          title: 'Tattoo Demo',
          durationSec: 10,
          aspectRatio: '9:16',
          originalSummary: 'Demo',
          adaptationPlan: 'Replace product',
        },
        assets: [],
        shots: [
          {
            index: 1,
            startSec: 0,
            endSec: 10,
            description: 'Close-up',
            prompt: 'Show tattoo preview',
            assets: [],
            voiceover: { text: 'Try this tattoo!' },
          },
        ],
      },
    });
    expect(report.passed).toBe(true);
    expect(report.checks.every((c) => c.passed)).toBe(true);
  });
});
