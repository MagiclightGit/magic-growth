import { describe, expect, it } from 'vitest';
import {
  classifyExtractionError,
  dedupeCandidates,
  hasReadableEvidence,
  reportSources,
  validateCandidateSources,
} from './extract.js';
import type { CandidateInput } from '@guangmo/contracts';
import { extractionOutput } from '@guangmo/contracts';
import { z } from 'zod';
import {
  extractionModelOutput,
  timedExtractionModelOutput,
} from './extraction-schema.js';
describe('candidate evidence provenance', () => {
  it('uses relay-compatible string fields while rejecting invalid domain values locally', () => {
    const wireSchema = JSON.stringify(z.toJSONSchema(extractionModelOutput));
    expect(wireSchema).not.toContain('"format":"uri"');
    expect(wireSchema).not.toContain('"format":"date-time"');
    const timedWire = JSON.stringify(
      z.toJSONSchema(timedExtractionModelOutput),
    );
    expect(timedWire).not.toContain('"format"');
    expect(timedWire).toContain('eventStartsAt');
    expect(timedWire).not.toContain('sourceTimes');
    const value = {
      candidates: [
        {
          title: 'A finding',
          summary: 'A summary',
          product: 'MagicTattoo',
          market: 'US',
          category: 'industry',
          claimType: 'fact',
          publishedAt: null,
          language: null,
          tags: [],
          suggestedAction: '',
          sources: [
            { url: 'javascript:alert(1)', title: '', evidence: 'Claim' },
          ],
        },
      ],
    };
    expect(extractionModelOutput.safeParse(value).success).toBe(true);
    expect(extractionOutput.safeParse(value).success).toBe(false);
    value.candidates[0]!.sources[0]!.url = 'https://example.com';
    expect(extractionOutput.safeParse(value).success).toBe(true);
    expect(
      extractionOutput.safeParse({
        candidates: [{ ...value.candidates[0], publishedAt: 'yesterday' }],
      }).success,
    ).toBe(false);
  });
  it('recovers report URLs for historical runs and deduplicates tracking variants', () => {
    const result = reportSources(
      'See [official](https://example.com/docs). Also https://example.com/guide.',
      [
        { url: 'https://example.com/docs?utm_source=research' },
        { url: 'javascript:alert(1)' },
      ],
    );
    expect(result.map((v) => v.url)).toEqual([
      'https://example.com/docs',
      'https://example.com/guide',
    ]);
  });
  it('refuses invented sources even when the structured output otherwise parses', () => {
    const candidate: CandidateInput = {
      title: 'A finding',
      summary: 'A summary',
      product: 'MagicTattoo',
      market: 'US',
      category: 'industry',
      claimType: 'fact',
      publishedAt: null,
      language: null,
      tags: [],
      suggestedAction: '',
      sources: [
        { url: 'https://invented.example.com', title: '', evidence: 'Claim' },
      ],
    };
    expect(() =>
      validateCandidateSources([candidate], [{ url: 'https://example.com' }]),
    ).toThrow('报告之外');
    candidate.sources[0]!.url = 'https://example.com?utm_source=test';
    expect(
      validateCandidateSources([candidate], [{ url: 'https://example.com' }]),
    ).toHaveLength(1);
  });

  it('excludes unavailable JS-shell URLs from extractable sources and detects unreadable runs (F01/F02)', () => {
    const report =
      '核对 https://magictattoo.ai/ 时仅读到 You need to enable JavaScript to run this app.，核对未完成。';
    expect(reportSources(report, [], ['https://magictattoo.ai/'])).toEqual([]);
    expect(hasReadableEvidence(report, [], ['https://magictattoo.ai/'])).toBe(
      false,
    );
    expect(
      hasReadableEvidence(
        '基于官网说明，定价为 $19/月。https://example.com/pricing',
        [{ url: 'https://example.com/pricing' }],
        [],
      ),
    ).toBe(true);
  });

  it('classifies extraction errors into retryable vs non-retryable categories and deduplicates candidates (F02)', () => {
    const configErr = classifyExtractionError(new Error('研究服务尚未配置'));
    expect(configErr.category).toBe('config_missing');
    expect(configErr.retryable).toBe(false);

    const parsed = extractionOutput.safeParse({ candidates: 'bad' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const parseErr = classifyExtractionError(parsed.error);
      expect(parseErr.category).toBe('parse_error');
      expect(parseErr.retryable).toBe(true);
    }

    const base: CandidateInput = {
      title: 'Pricing Update',
      summary: 'Detailed summary of pricing update',
      product: 'MagicTattoo',
      market: 'US',
      category: 'competitor',
      claimType: 'fact',
      publishedAt: '2026-11-25',
      language: 'en',
      tags: [],
      suggestedAction: '',
      sources: [
        {
          url: 'https://example.com/pricing?utm_source=x',
          title: '',
          evidence: 'Price changed',
        },
      ],
    };
    const duplicate: CandidateInput = {
      ...base,
      title: '  pricing   update ',
      sources: [
        {
          url: 'https://example.com/pricing',
          title: '',
          evidence: 'Price changed',
        },
      ],
    };
    expect(dedupeCandidates([base, duplicate])).toHaveLength(1);
    expect(
      dedupeCandidates(
        [base],
        new Set(['https://example.com/pricing::pricing update']),
      ),
    ).toHaveLength(0);
  });
});
