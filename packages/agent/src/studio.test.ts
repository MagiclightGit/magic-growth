import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  resolveDownloadUrl,
  runStudioQualityChecks,
  scriptSimilarity,
  verifyVideoWebhookSignature,
} from './index.js';

describe('studio QC checks and provider adapter safety', () => {
  const validSegments = [
    {
      key: 'opening' as const,
      label: '开头',
      startSec: 0,
      endSec: 5,
      narration: '今天这项更新直接改变了创作者工作流。',
      caption: '今天这项更新直接改变创作者工作流',
      visualCue: '',
    },
    {
      key: 'fact' as const,
      label: '事实',
      startSec: 5,
      endSec: 20,
      narration: '官方公告于今日发布，公开基准与套餐均已公布。',
      caption: '官方公告发布，公开基准与套餐已公布',
      visualCue: '',
    },
    {
      key: 'explainer' as const,
      label: '解释',
      startSec: 20,
      endSec: 38,
      narration: '从现有公开资料看，主要影响集中在中小团队成本结构。',
      caption: '主要影响集中在中小团队成本结构',
      visualCue: '',
    },
    {
      key: 'ending' as const,
      label: '结尾',
      startSec: 38,
      endSec: 45,
      narration: '评论区留下你想实测的功能，我们下期继续拆解。',
      caption: '评论区留下你想实测的功能',
      visualCue: '',
    },
  ];

  it('passes QC when facts, sources, segments, subtitles, duration, media, and A/B differentiation all hold', () => {
    const report = runStudioQualityChecks({
      verifiedFact: true,
      sources: [
        {
          url: 'https://example.com/news',
          title: 'Official post',
          publisher: 'Example',
          publishedAt: '2026-12-01',
          excerpt: 'Verified excerpt',
        },
      ],
      angle: 'flash',
      script: validSegments.map((s) => s.narration).join('\n'),
      segments: validSegments,
      durationSec: 45,
      mediaUrl: 'https://cdn.example.com/video-v1.mp4',
      siblingScript:
        '完全不同角度的原因拆解：本次行业定价重构源于算力单价变化与市场竞争格局调整。',
    });
    expect(report.passed).toBe(true);
    expect(scriptSimilarity('今天发布新品', '今天发布新品')).toBe(1);
  });

  it('flags unverified facts, missing media, subtitle overflow, and high A/B duplication', () => {
    const baseScript = validSegments.map((s) => s.narration).join('\n');
    const report = runStudioQualityChecks({
      verifiedFact: false,
      sources: [],
      angle: 'explainer',
      script: baseScript,
      segments: [
        { ...validSegments[0]!, caption: '超长字幕'.repeat(25) },
        ...validSegments.slice(1),
      ],
      durationSec: 45,
      mediaUrl: null,
      siblingScript: baseScript,
    });
    expect(report.passed).toBe(false);
    const failedKeys = report.checks.filter((c) => !c.passed).map((c) => c.key);
    expect(failedKeys).toEqual(
      expect.arrayContaining([
        'facts_and_sources',
        'subtitle_safe_area',
        'media_availability',
        'ab_differentiation',
      ]),
    );
  });

  it('verifies HMAC webhook signatures and signs private media URLs', () => {
    const body = JSON.stringify({
      providerTaskId: 'task-123',
      status: 'succeeded',
    });
    const secret = 'super-secret-webhook-key';
    const sig = createHmac('sha256', secret).update(body).digest('hex');
    expect(verifyVideoWebhookSignature(body, `sha256=${sig}`, secret)).toBe(
      true,
    );
    expect(verifyVideoWebhookSignature(body, 'sha256=deadbeef', secret)).toBe(
      false,
    );

    const signed = resolveDownloadUrl(
      {
        mediaStorageBaseUrl: 'https://storage.internal.example',
        mediaStorageApiKey: 'storage-signing-key',
      },
      'https://storage.internal.example/videos/v1.mp4',
    );
    expect(signed.signed).toBe(true);
    expect(signed.url).toContain('sig=');
    expect(signed.url).toContain('expires=');
  });
});
