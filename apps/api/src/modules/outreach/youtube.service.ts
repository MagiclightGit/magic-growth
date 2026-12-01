import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  GoneException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { YouTubeCandidate } from '@guangmo/contracts';
import { z } from 'zod';
import { env } from '../../config/env.js';

const channelId = z.string().regex(/^UC[\w-]{22}$/);
const searchResponse = z.object({
  items: z
    .array(
      z.object({
        id: z.object({ videoId: z.string().regex(/^[\w-]{11}$/) }),
        snippet: z.object({ channelId, title: z.string() }),
      }),
    )
    .max(25),
});
const channelsResponse = z.object({
  items: z
    .array(
      z.object({
        id: channelId,
        snippet: z.object({ title: z.string() }),
        statistics: z.object({
          hiddenSubscriberCount: z.boolean().optional(),
          subscriberCount: z.string().regex(/^\d+$/).optional(),
        }),
      }),
    )
    .max(25),
});

@Injectable()
export class YouTubeService {
  async search(product: string, actor: string, keyword: string) {
    const key = process.env.YOUTUBE_DATA_API_KEY?.trim();
    if (!key)
      throw new ServiceUnavailableException(
        '尚未配置 YouTube 数据源，请联系管理员',
      );

    async function request(endpoint: string, params: Record<string, string>) {
      const url = new URL(`https://www.googleapis.com/youtube/v3/${endpoint}`);
      url.search = new URLSearchParams(params).toString();
      let response: Response;
      try {
        response = await fetch(url, {
          headers: { 'X-Goog-Api-Key': key! },
          signal: AbortSignal.timeout(5000),
        });
      } catch {
        throw new BadGatewayException('YouTube 请求超时或连接失败，请稍后重试');
      }
      if (response.status === 403 || response.status === 429)
        throw new ServiceUnavailableException(
          'YouTube 请求受限，请检查 API 密钥和搜索配额',
        );
      if (!response.ok) throw new BadGatewayException('YouTube 数据源暂不可用');
      return response.json().catch(() => {
        throw new BadGatewayException('YouTube 返回了无法读取的数据');
      });
    }

    const search = searchResponse.safeParse(
      await request('search', {
        part: 'snippet',
        type: 'video',
        q: keyword,
        maxResults: '25',
      }),
    );
    if (!search.success)
      throw new BadGatewayException('YouTube 搜索结果格式异常');
    const videos = new Map<string, (typeof search.data.items)[number]>();
    for (const video of search.data.items) {
      if (!videos.has(video.snippet.channelId))
        videos.set(video.snippet.channelId, video);
    }
    if (!videos.size) return [];

    const channels = channelsResponse.safeParse(
      await request('channels', {
        part: 'snippet,statistics',
        id: [...videos.keys()].join(','),
      }),
    );
    if (!channels.success)
      throw new BadGatewayException('YouTube 频道详情格式异常');
    const collectedAt = new Date().toISOString();
    return channels.data.items.flatMap((channel): YouTubeCandidate[] => {
      const video = videos.get(channel.id);
      if (!video) return [];
      const name = channel.snippet.title
        .replaceAll('\0', '')
        .trim()
        .slice(0, 200);
      const source = {
        channelId: channel.id,
        videoId: video.id.videoId,
        videoTitle: video.snippet.title.replaceAll('\0', '').slice(0, 200),
        keyword,
        collectedAt,
        subscribers: channel.statistics.hiddenSubscriberCount
          ? null
          : (channel.statistics.subscriberCount ?? null),
      };
      const payload = Buffer.from(
        JSON.stringify({ product, actor, name, source }),
      ).toString('base64url');
      return [
        {
          name,
          source,
          token: `${payload}.${this.sign(payload).toString('base64url')}`,
        },
      ];
    });
  }

  verify(product: string, actor: string, token: string) {
    const [payload, signature, extra] = token.split('.');
    const expected = this.sign(payload ?? '');
    const actual = Buffer.from(signature ?? '', 'base64url');
    if (
      !payload ||
      extra !== undefined ||
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    )
      throw new BadRequestException('候选凭据无效，请重新搜索');
    const candidate = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as Pick<YouTubeCandidate, 'name' | 'source'> & {
      product: string;
      actor: string;
    };
    if (candidate.product !== product || candidate.actor !== actor)
      throw new BadRequestException('候选不属于当前产品或账号，请重新搜索');
    if (Date.now() - Date.parse(candidate.source.collectedAt) > 30 * 60 * 1000)
      throw new GoneException('候选已过期，请重新搜索');
    return candidate;
  }

  private sign(payload: string) {
    return createHmac('sha256', env.BETTER_AUTH_SECRET)
      .update('outreach-youtube:')
      .update(payload)
      .digest();
  }
}
