import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  GoneException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { YouTubeCandidate } from '@guangmo/contracts';
import {
  discoverYouTubeContacts,
  pickBestPublicContact,
  searchYouTube,
} from '@guangmo/agent/youtube';
import { env } from '../../config/env.js';

@Injectable()
export class YouTubeService {
  contacts(channel: string, videoId?: string) {
    return discoverYouTubeContacts(process.env.YOUTUBE_DATA_API_KEY, channel, {
      videoId,
      scanExternalLinks: true,
    }).catch((error: Error) => {
      if (
        error.message.includes('未配置') ||
        error.message.includes('请求受限')
      )
        throw new ServiceUnavailableException(error.message);
      throw new BadGatewayException(
        '无法读取 YouTube 频道公开简介，请稍后重试',
      );
    });
  }

  async search(product: string, actor: string, keyword: string) {
    const key = process.env.YOUTUBE_DATA_API_KEY;
    if (!key?.trim())
      throw new ServiceUnavailableException(
        '尚未配置 YouTube 数据源，请联系管理员',
      );
    const hits = await searchYouTube(key, keyword).catch((error: Error) => {
      if (error.message.includes('请求受限'))
        throw new ServiceUnavailableException(error.message);
      throw new BadGatewayException(error.message);
    });
    return hits.map(
      ({ name, source, country, creatorType, publicContacts }) => {
        const best = pickBestPublicContact(publicContacts);
        const contact = best
          ? { email: best.email, source: best.source }
          : null;
        const payload = Buffer.from(
          JSON.stringify({
            product,
            actor,
            name,
            source,
            country: country ?? source.country ?? null,
            creatorType: creatorType ?? null,
            contact,
          }),
        ).toString('base64url');
        return {
          name,
          source,
          country: country ?? source.country ?? null,
          creatorType: creatorType ?? null,
          email: best?.email ?? null,
          token: `${payload}.${this.sign(payload).toString('base64url')}`,
        };
      },
    );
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
    ) as Pick<
      YouTubeCandidate,
      'name' | 'source' | 'country' | 'creatorType'
    > & {
      product: string;
      actor: string;
      contact?: { email: string; source: string } | null;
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
