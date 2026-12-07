import { z } from 'zod';
import type { TrendsSnapshot } from '@guangmo/contracts';

const actor = 'apify~google-trends-scraper';
const responseSchema = z
  .array(
    z.object({
      searchTerm: z.string(),
      interestOverTime_timelineData: z
        .array(
          z.object({
            time: z.coerce.number().int().min(1).max(4_102_444_800),
            value: z.array(z.number().min(0).max(100)),
            hasData: z.array(z.boolean()),
          }),
        )
        .max(1000),
      relatedQueries_rising: z
        .array(
          z.object({
            query: z.string().trim().min(1).max(250),
            formattedValue: z.string().trim().min(1).max(60),
          }),
        )
        .max(100),
    }),
  )
  .length(1);

export async function collectApifyTrends(
  keyword: string,
  market: string,
): Promise<TrendsSnapshot> {
  const token = process.env.APIFY_TOKEN?.trim();
  if (!token) throw new Error('来源 Apify 尚未配置');
  const parameters = new URLSearchParams({
    timeout: '150',
    maxTotalChargeUsd: '0.02',
    clean: 'true',
  });
  const response = await fetch(
    `https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?${parameters}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(165000),
      body: JSON.stringify({
        searchTerms: [keyword],
        geo: market === 'UK' ? 'GB' : 'US',
        isMultiple: false,
        timeRange: 'today 3-m',
      }),
    },
  ).catch(() => {
    throw new Error('来源 Apify 请求未完成，请检查运行记录后再试');
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const details = z
      .object({ error: z.object({ type: z.string(), message: z.string() }) })
      .safeParse(body);
    if (details.success) {
      const { type, message } = details.data.error;
      if (
        type === 'run-timeout-exceeded' ||
        /status: TIMED-OUT\b/.test(message)
      )
        throw new Error('来源 Apify 采集超时，请查看采集器运行日志');
      if (type === 'run-failed')
        throw new Error('来源 Apify 采集器运行失败，请查看运行日志');
    }
    throw new Error(`来源 Apify 返回 HTTP ${response.status}`);
  }
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) throw new Error('来源 Apify 未返回可识别的趋势数据');
  const [row] = parsed.data;
  if (
    !row ||
    row.searchTerm.trim().toLowerCase() !== keyword.trim().toLowerCase()
  )
    throw new Error('来源 Apify 返回的关键词与采集配置不一致');
  return {
    points: row.interestOverTime_timelineData
      .map((point) => ({
        timestamp: new Date(point.time * 1000).toISOString(),
        value: point.hasData[0] ? (point.value[0] ?? null) : null,
      }))
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
    rising: row.relatedQueries_rising.map(({ query, formattedValue }) => ({
      query,
      label: formattedValue,
    })),
  };
}
