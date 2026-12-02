import { describe, expect, it } from 'vitest';
import {
  buildProductResearchContext,
  candidateInput,
  canTransitionTask,
  deriveBriefCollectionStatus,
  formatZodError,
  isProductContextIncomplete,
  productCompetitorFocusPlaceholder,
  productResearchPlaceholder,
  summarizeResearchRun,
  taskInput,
} from './index.js';
describe('collection workflow boundaries', () => {
  it('requires review before completion and supports deliberate retries', () => {
    expect(canTransitionTask('pending', 'completed')).toBe(false);
    expect(canTransitionTask('in_progress', 'completed')).toBe(false);
    expect(canTransitionTask('in_review', 'completed')).toBe(true);
    expect(canTransitionTask('completed', 'in_progress')).toBe(false);
    expect(canTransitionTask('failed', 'pending')).toBe(true);
  });
  it('requires an assignee and channel for actionable tasks', () => {
    expect(
      taskInput.safeParse({
        title: 'New topic',
        kind: 'content',
        channel: '',
        assigneeId: '',
        dueAt: null,
        priority: 'normal',
      }).success,
    ).toBe(false);
  });
  it('keeps unknown publication dates nullable and rejects non-web evidence', () => {
    const value = {
      title: 'A finding',
      summary: 'A supported summary',
      product: 'MagicTattoo',
      market: 'US',
      category: 'industry',
      claimType: 'analysis',
      publishedAt: null,
      language: null,
      tags: [],
      suggestedAction: '',
      sources: [
        { url: 'https://example.com', title: '', evidence: 'Evidence summary' },
      ],
    };
    expect(candidateInput.safeParse(value).success).toBe(true);
    const dated = candidateInput.parse({
      ...value,
      publishedAt: '2026-11-12',
      eventStartsAt: '2026-11-20',
      eventEndsAt: '2026-11-22',
    });
    expect(dated.publishedAt).toBe('2026-11-12');
    expect(dated.eventStartsAt).toBe('2026-11-20');
    expect(
      candidateInput.safeParse({ ...value, eventStartsAt: '2026-02-30' })
        .success,
    ).toBe(false);
    expect(candidateInput.safeParse({ ...value, sources: [] }).success).toBe(
      false,
    );
    expect(
      candidateInput.safeParse({
        ...value,
        sources: [{ ...value.sources[0], url: 'javascript:alert(1)' }],
      }).success,
    ).toBe(false);
  });

  it('produces field-level Chinese validation errors for missing task assignee and invalid candidate dates (F07/F08)', () => {
    const taskResult = taskInput.safeParse({
      title: '跟进选题',
      kind: 'content',
      channel: 'TikTok',
      assigneeId: '',
      dueAt: null,
      priority: 'normal',
    });
    expect(taskResult.success).toBe(false);
    if (!taskResult.success) {
      const formatted = formatZodError(taskResult.error);
      expect(formatted.fieldErrors.assigneeId).toBe('请选择负责人');
      expect(formatted.message).not.toContain('Too small');
    }

    const baseCandidate = {
      title: '测试候选',
      summary: '这是一条用于验证日期报错的测试候选摘要',
      product: 'MagicTattoo',
      market: 'US',
      category: 'industry',
      claimType: 'fact',
      publishedAt: '2026-13-40',
      eventStartsAt: '2026-11-25',
      eventEndsAt: '2026-11-20',
      language: null,
      tags: [],
      suggestedAction: '',
      sources: [
        { url: 'https://example.com', title: '', evidence: '有效摘录' },
      ],
    };
    const candidateResult = candidateInput.safeParse(baseCandidate);
    expect(candidateResult.success).toBe(false);
    if (!candidateResult.success) {
      const formatted = formatZodError(candidateResult.error);
      expect(formatted.fieldErrors.publishedAt).toContain('YYYY-MM-DD');
      expect(formatted.message).not.toContain('Invalid input');
    }

    const rangeResult = candidateInput.safeParse({
      ...baseCandidate,
      publishedAt: '2026-11-25',
    });
    expect(rangeResult.success).toBe(false);
    if (!rangeResult.success) {
      const formatted = formatZodError(rangeResult.error);
      expect(formatted.fieldErrors.eventEndsAt).toContain('不能早于开始日期');
    }
  });

  it('splits research status cleanly across execution, evidence availability, and extraction (F03)', () => {
    const failedUnverified = summarizeResearchRun({
      status: 'succeeded',
      result:
        '仅读到 You need to enable JavaScript to run this app.，核对未完成',
      extractionStatus: 'failed',
      validSourceCount: 0,
      unavailableSourceCount: 1,
      candidateCount: 0,
      evidenceStatus: 'unverified',
    });
    expect(failedUnverified.label).toBe('部分完成 · 核对未完成 · 整理失败');
    expect(failedUnverified.variant).toBe('danger');
    expect(failedUnverified.needsAttention).toBe(true);

    const healthy = summarizeResearchRun({
      status: 'succeeded',
      result: '核对完成',
      extractionStatus: 'succeeded',
      extractionOutcome: 'candidates',
      validSourceCount: 3,
      unavailableSourceCount: 0,
      candidateCount: 2,
      evidenceStatus: 'verified',
    });
    expect(healthy.label).toBe('已完成');
    expect(healthy.variant).toBe('success');
    expect(healthy.detail).toContain('3 个有效来源');
    expect(healthy.detail).toContain('2 条候选');
  });

  it('distinguishes all five daily brief collection states (F06)', () => {
    expect(
      deriveBriefCollectionStatus({ entries: [], leads: [], coverage: [] }),
    ).toBe('unconfigured');
    expect(
      deriveBriefCollectionStatus({
        entries: [],
        leads: [],
        coverage: [{ name: 'Feed A', state: 'unobserved', completedAt: null }],
      }),
    ).toBe('not_executed');
    expect(
      deriveBriefCollectionStatus({
        entries: [],
        leads: [],
        coverage: [{ name: 'Feed A', state: 'failed', completedAt: null }],
      }),
    ).toBe('failed');
    expect(
      deriveBriefCollectionStatus({
        entries: [],
        leads: [],
        coverage: [
          {
            name: 'Feed A',
            state: 'succeeded',
            completedAt: '2026-11-25T00:00:00Z',
          },
        ],
      }),
    ).toBe('succeeded_empty');
    expect(
      deriveBriefCollectionStatus({
        entries: [
          {
            id: '1',
            section: 'competitor',
            title: 'T',
            summary: 'S',
            sourceUrl: 'https://example.com',
            publishedAt: '2026-11-25',
            action: '',
          },
        ],
        leads: [],
        coverage: [],
      }),
    ).toBe('succeeded_with_items');
  });

  it('adapts research & competitor prompts to the active product without leaking other products (F10)', () => {
    const magicLight = {
      id: 'MagicLight',
      name: 'MagicLight',
      description: '',
      researchSubject: 'AI 长视频生成工具',
      targetUsers: 'YouTube 内容创作者',
      primaryMarkets: 'US / UK',
      exampleQuestions: ['对比欧美 AI 长视频工具最新定价与留存卖点'],
      competitorFocusExample: '长视频生成时长、角色一致性与订阅套餐',
      archived: false,
    };
    const blankProduct = {
      id: 'MagicTattoo',
      name: 'MagicTattoo',
      description: '',
      archived: false,
    };
    expect(isProductContextIncomplete(blankProduct)).toBe(true);
    expect(isProductContextIncomplete(magicLight)).toBe(false);
    expect(productResearchPlaceholder(magicLight)).toContain('AI 长视频工具');
    expect(productResearchPlaceholder(blankProduct)).toContain('MagicTattoo');
    expect(productResearchPlaceholder(blankProduct)).not.toContain('纹身师');
    expect(productCompetitorFocusPlaceholder(magicLight)).toContain(
      '角色一致性',
    );
    expect(productCompetitorFocusPlaceholder(blankProduct)).not.toContain(
      '视频生成能力',
    );
    expect(buildProductResearchContext(magicLight)).toContain(
      'YouTube 内容创作者',
    );
  });
});
