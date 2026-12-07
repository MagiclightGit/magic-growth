import { describe, expect, it } from 'vitest';
import { trendBatchWindow } from '@guangmo/contracts';
import { validateTrendOpportunities } from './trend-opportunity.js';

const finding = { conclusion: '有用户需要比较几个方案', evidenceIds: [1] };
const opportunity = {
  query: 'tattoo cover up',
  audience: '在寻找遮盖方案的用户',
  intent: { ...finding, type: 'comparison' },
  gap: finding,
  payment: { ...finding, uncertainty: '付费转化尚待验证' },
  test: { action: '制作两个对比方案', successMetric: '统计方案选择率' },
  priority: { demand: 2, gap: 3, payment: 3 },
};
const evidence = [{ url: 'https://example.com/pricing', title: '公开定价' }];
const queries = ['Tattoo Cover Up'];
function validate(opportunities: unknown[]) {
  return validateTrendOpportunities(
    { opportunities, coverageNote: '已核对目前可见的公开证据' },
    evidence,
    queries,
  );
}

describe('热点机会 schema', () => {
  it('保留采集查询及来源，并接受零机会', () => {
    expect(validate([opportunity]).opportunities[0]?.query).toBe(queries[0]);
    expect(validate([]).opportunities).toEqual([]);
  });

  it('拒绝未采集查询、重复查询、缺失依据与越界引用', () => {
    expect(() =>
      validate([{ ...opportunity, query: 'invented query' }]),
    ).toThrow();
    expect(() => validate([opportunity, opportunity])).toThrow();
    expect(() =>
      validate([{ ...opportunity, gap: { ...finding, evidenceIds: [] } }]),
    ).toThrow();
    expect(() =>
      validate([
        {
          ...opportunity,
          payment: { ...opportunity.payment, evidenceIds: [2] },
        },
      ]),
    ).toThrow();
  });

  it('以北京时间零点作为批次边界', () => {
    const before = trendBatchWindow(new Date('2026-12-07T15:59:59Z'));
    const after = trendBatchWindow(new Date('2026-12-07T16:00:00Z'));
    expect(before.day).toBe('2026-12-06');
    expect(after.day).toBe('2026-12-07');
    expect(after.start).toEqual(before.end);
  });
});
