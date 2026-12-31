import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  socialPlatform,
  type SocialAccount,
  type SocialPlatform,
  type SocialPublish,
} from '@guangmo/contracts';

const id = z.string().min(1);
const team = z.object({
  id,
  socialAccounts: z.array(
    z.object({
      id,
      teamId: id,
      type: id,
      username: z.string().nullish(),
      displayName: z.string().nullish(),
      externalId: z.string().nullish(),
      providerPageId: z.string().nullish(),
      deletedAt: z.string().nullish(),
    }),
  ),
});
const receipt = z.object({
  id,
  teamId: id,
  referenceKey: id,
  status: id,
  externalData: z
    .record(z.string(), z.object({ permalink: z.string().nullish() }).nullish())
    .nullish(),
});
export class BundleError extends Error {
  constructor(readonly status: number) {
    super(`Bundle Social 请求失败 (${status})`);
  }
}
export class BundleSocial {
  constructor(private key: string) {}
  private async request<T>(
    schema: z.ZodType<T>,
    path: string,
    body?: unknown,
    method = body ? 'POST' : 'GET',
  ) {
    const res = await fetch(`https://api.bundle.social/api/v1/${path}`, {
      method,
      redirect: 'error',
      headers: { 'x-api-key': this.key, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(path.startsWith('upload/') ? 90000 : 12000),
    });
    if (!res.ok) throw new BundleError(res.status);
    return schema.parse(await res.json());
  }
  async accounts(
    teamId: string,
  ): Promise<(SocialAccount & { identity: string | null })[]> {
    const data = await this.request(team, `team/${encodeURIComponent(teamId)}`);
    if (data.id !== teamId) throw new Error('团队不匹配');
    return data.socialAccounts.flatMap((a) => {
      const p = socialPlatform.safeParse(a.type);
      if (!p.success || a.teamId !== teamId || a.deletedAt) return [];
      const stable = a.providerPageId?.trim() || a.externalId?.trim();
      return [
        {
          identity: stable
            ? createHash('sha256')
                .update(JSON.stringify([p.data, stable]))
                .digest('hex')
            : null,
          platform: p.data,
          name: a.displayName || a.username || p.data,
          account: createHash('sha256')
            .update(
              JSON.stringify([
                teamId,
                a.type,
                a.id,
                a.externalId,
                a.providerPageId,
              ]),
            )
            .digest('hex'),
        },
      ];
    });
  }
  createTeam(product: string) {
    return this.request(z.object({ id }), 'team/', {
      name: `Magic Growth · ${product}`,
    });
  }
  async portal(teamId: string, platform: SocialPlatform, redirectUrl: string) {
    return this.request(
      z.object({ url: z.url({ protocol: /^https$/ }) }),
      'social-account/create-portal-link',
      {
        teamId,
        socialAccountTypes: [socialPlatform.parse(platform)],
        redirectUrl,
        language: 'zh',
        expiresIn: 10,
        maxSocialAccountsConnected: 1,
      },
    );
  }
  disconnect(teamId: string, platform: SocialPlatform) {
    return this.request(
      z.object({ id }),
      'social-account/disconnect',
      { teamId, type: socialPlatform.parse(platform) },
      'DELETE',
    );
  }
  async upload(teamId: string, url: string) {
    const media = await this.request(
      z.object({ id, teamId: z.literal(teamId), type: z.literal('video') }),
      'upload/from-url',
      { teamId, url },
    );
    return media.id;
  }
  publish(
    teamId: string,
    referenceKey: string,
    platform: SocialPlatform,
    content: SocialContent,
    uploadId: string,
  ) {
    return this.request(z.object({ id, teamId: z.literal(teamId) }), 'post/', {
      teamId,
      referenceKey,
      title: platform === 'YOUTUBE' ? content.title : referenceKey,
      postDate: new Date().toISOString(),
      status: 'SCHEDULED',
      socialAccountTypes: [socialPlatform.parse(platform)],
      data: { [platform]: socialPayload(platform, content, uploadId) },
    });
  }
  async uploadCover(teamId: string, url: string) {
    const image = await this.request(
      z.object({
        teamId: z.literal(teamId),
        type: z.literal('image'),
        url: z.url({ protocol: /^https$/ }),
      }),
      'upload/from-url',
      { teamId, url },
    );
    return image.url;
  }
  lookup(key: string) {
    return this.request(
      receipt,
      `post/reference-key/${encodeURIComponent(key)}`,
    );
  }
}
type SocialContent = Omit<
  SocialPublish,
  'product' | 'targets' | 'videoId' | 'revisionId' | 'scheduledAt'
>;
export function socialPayload(
  platform: SocialPlatform,
  c: SocialContent,
  upload: string,
) {
  const uploadIds = [upload];
  const common = {
    ...(c.coverUrl ? { thumbnail: c.coverUrl } : {}),
    uploadIds,
    text: c.caption,
    isAiGenerated: c.synthetic,
  };
  switch (platform) {
    case 'INSTAGRAM':
    case 'FACEBOOK':
      return { ...common, type: 'REEL' };
    case 'TIKTOK':
      return {
        ...common,
        type: 'VIDEO',
        privacy: c.tiktokPrivacy,
        uploadToDraft: false,
      };
    case 'YOUTUBE':
      return {
        ...(c.coverUrl ? { thumbnail: c.coverUrl } : {}),
        uploadIds,
        text: c.title,
        description: c.caption,
        type: c.youtubeType,
        privacy: c.youtubePrivacy,
        containsSyntheticMedia: c.synthetic,
      };
  }
}
