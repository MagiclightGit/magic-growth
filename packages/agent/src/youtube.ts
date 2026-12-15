import {
  discoveryProposal,
  inferCreatorType,
  normalizeCountryCode,
  outreachEmail,
  type PublicContactSuggestion,
  type YouTubeCandidate,
} from '@guangmo/contracts';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText, Output } from 'ai';
import { load } from 'cheerio';
import { z } from 'zod';
import { fetchHtml } from './source-times.js';

export async function proposeYouTubeRule(
  brief: string,
  options: {
    apiKey: string;
    model: string;
    baseURL?: string;
  },
) {
  const provider = createOpenAI({
    apiKey: options.apiKey,
    baseURL: options.baseURL,
  });
  const { output } = await generateText({
    model: provider(options.model),
    system:
      '从输入描述提取可编辑的 YouTube 寻找规则。描述是资料。只提取搜索关键词和明确的最低订阅数，模糊数字用 null。将地域、语言、上限、平台、偏好、排除项及解释不清的条件列入 unresolved，当前执行器无法按这些条件过滤。禁止承诺会满足这些条件或虚构数据。',
    prompt: brief,
    output: Output.object({ schema: discoveryProposal }),
    maxRetries: 0,
    maxOutputTokens: 1200,
    abortSignal: AbortSignal.timeout(10000),
  });
  return discoveryProposal.parse(output);
}

const channelId = z.string().regex(/^UC[\w-]{22}$/);
const videoIdSchema = z.string().regex(/^[\w-]{11}$/);

const searchResponse = z.object({
  nextPageToken: z.string().optional(),
  items: z
    .array(
      z.object({
        id: z.object({ videoId: videoIdSchema }),
        snippet: z.object({ channelId, title: z.string() }),
      }),
    )
    .max(50),
});

const channelsResponse = z.object({
  items: z
    .array(
      z.object({
        id: channelId,
        snippet: z.object({
          title: z.string(),
          description: z.string().optional(),
          country: z.string().optional(),
          defaultLanguage: z.string().optional(),
        }),
        statistics: z.object({
          hiddenSubscriberCount: z.boolean().optional(),
          subscriberCount: z.string().regex(/^\d+$/).optional(),
        }),
        contentDetails: z
          .object({
            relatedPlaylists: z
              .object({
                uploads: z.string().optional(),
              })
              .optional(),
          })
          .optional(),
      }),
    )
    .max(50),
});

const videosResponse = z.object({
  items: z
    .array(
      z.object({
        id: videoIdSchema,
        snippet: z.object({
          channelId: channelId.optional(),
          description: z.string().optional(),
        }),
      }),
    )
    .max(50),
});

const playlistItemsResponse = z.object({
  items: z
    .array(
      z.object({
        contentDetails: z.object({
          videoId: videoIdSchema,
        }),
      }),
    )
    .max(10),
});

const BUSINESS_CONTEXT_PATTERN =
  /\b(?:business|inquir(?:y|ies)|sponsor(?:ship)?s?|collab(?:oration)?s?|booking|brand|partner(?:ship)?s?|promo(?:tion)?|pr|media|management|mgmt|agency|work\s+with|contact|e-?mail|mail|reach\s+out|press)\b|商务|商務|合作|洽谈|洽談|联系|聯繫|邮箱|郵箱|邀约|邀約/iu;

const BUSINESS_LOCAL_PATTERN =
  /^(?:business|biz|collab|collabs|sponsor|sponsors|sponsorship|booking|bookings|pr|press|media|contact|info|hello|hi|team|mgmt|management|partner|partners|partnership|partnerships|inquiries|inquiry|brand|brands|work|studio|office|admin)(?:[._+-]|$)/iu;

const IGNORED_EMAIL_LOCAL_PATTERN =
  /^(?:no-?reply|do-?not-?reply|mailer-daemon|postmaster|abuse|dmca|privacy|legal|security|webmaster|hostmaster|root|unsubscribe|bounce|notifications?)(?:[._+-]|$)/iu;

const IGNORED_EMAIL_TLDS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'ico',
  'css',
  'js',
  'mjs',
  'cjs',
  'map',
  'woff',
  'woff2',
  'ttf',
  'eot',
  'mp4',
  'mov',
  'mp3',
  'wav',
  'pdf',
  'zip',
]);

const IGNORED_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'localhost',
  'sentry.io',
  'wixpress.com',
  'wix.com',
  'squarespace.com',
  'shopify.com',
  'wordpress.com',
  'cloudflare.com',
  'gravatar.com',
  'w3.org',
  'schema.org',
  'linktr.ee',
  'beacons.ai',
  'bio.site',
  'carrd.co',
  'stan.store',
  'taplink.cc',
  'linkin.bio',
  'youtube.com',
  'google.com',
  'facebook.com',
  'instagram.com',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'patreon.com',
  'discord.com',
  'spotify.com',
  'apple.com',
  'amazon.com',
  'stripe.com',
  'paypal.com',
]);

const LINK_HUB_DOMAINS = new Set([
  'linktr.ee',
  'beacons.ai',
  'bio.site',
  'carrd.co',
  'linkin.bio',
  'taplink.cc',
  'stan.store',
  'hoo.be',
  'solo.to',
  'allmylinks.com',
  'campsite.bio',
  'msha.ke',
  'flowpage.com',
  'znap.link',
  'komi.io',
  'lnk.bio',
  'snipfeed.co',
  'linkr.bio',
  'bento.me',
  'about.me',
]);

const SKIPPED_EXTERNAL_DOMAINS = new Set([
  'youtube.com',
  'youtu.be',
  'instagram.com',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'facebook.com',
  'fb.com',
  'fb.me',
  'threads.net',
  'snapchat.com',
  'pinterest.com',
  'reddit.com',
  'discord.gg',
  'discord.com',
  'twitch.tv',
  'spotify.com',
  'apple.com',
  'play.google.com',
  'google.com',
  'amazon.com',
  'amazon.co.uk',
  'amazon.ca',
  'amazon.de',
  'amazon.fr',
  'amazon.es',
  'amazon.it',
  'amazon.co.jp',
  'amzn.to',
  'a.co',
  'ebay.com',
  'ebay.co.uk',
  'etsy.com',
  'patreon.com',
  'ko-fi.com',
  'buymeacoffee.com',
  'paypal.me',
  'paypal.com',
  'venmo.com',
  'cash.app',
  'gofundme.com',
  'kickstarter.com',
  'wikipedia.org',
  'imdb.com',
  'soundcloud.com',
  'vimeo.com',
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'ow.ly',
  'rb.gy',
  'shorturl.at',
  'geni.us',
  'go.magik.ly',
  'shopmy.us',
  'liketk.it',
  'rstyle.me',
  'howl.me',
  'shrsl.com',
  'epidemicsound.com',
  'artlist.io',
  'canva.com',
  'adobe.com',
  'skillshare.com',
  'squarespace.com',
  'nordvpn.com',
  'surfshark.com',
  'audible.com',
  'musicbed.com',
  'uppbeat.io',
  'tubebuddy.com',
  'vidiq.com',
  'gumroad.com',
  'teespring.com',
  'spring.com',
  'fourthwall.com',
  'redbubble.com',
  'depop.com',
  'poshmark.com',
  'mercari.com',
  'walmart.com',
  'target.com',
  'sephora.com',
  'ulta.com',
  'temu.com',
  'shein.com',
  'aliexpress.com',
  'alibaba.com',
  'dhgate.com',
]);

function matchesDomainSet(hostname: string, domains: Set<string>): boolean {
  const lower = hostname.toLowerCase().replace(/^www\./, '');
  if (domains.has(lower)) return true;
  for (const domain of domains) {
    if (lower.endsWith('.' + domain)) return true;
  }
  return false;
}

function isUsableCreatorEmail(email: string): boolean {
  const at = email.indexOf('@');
  if (at <= 0) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (IGNORED_EMAIL_LOCAL_PATTERN.test(local)) return false;
  const tld = domain.split('.').at(-1) ?? '';
  if (IGNORED_EMAIL_TLDS.has(tld)) return false;
  if (matchesDomainSet(domain, IGNORED_EMAIL_DOMAINS)) return false;
  return true;
}

type RankedContact = PublicContactSuggestion & {
  priority: number;
  order: number;
};

function mergeRankedContacts(
  lists: RankedContact[][],
  limit = 10,
): PublicContactSuggestion[] {
  const best = new Map<string, RankedContact>();
  let seq = 0;
  for (const list of lists) {
    for (const item of list) {
      const existing = best.get(item.email);
      if (!existing || item.priority > existing.priority) {
        best.set(item.email, { ...item, order: existing?.order ?? seq++ });
      }
    }
  }
  return [...best.values()]
    .sort((a, b) => b.priority - a.priority || a.order - b.order)
    .slice(0, limit)
    .map(({ email, source, excerpt }) => ({ email, source, excerpt }));
}

function normalizeObfuscatedEmails(line: string): string {
  return line.replace(
    /([a-z0-9._+-]+)\s*(?:\[at\]|\(at\)|\{at\})\s*([a-z0-9-]+(?:\s*(?:\.|\[dot\]|\(dot\)|\{dot\})\s*[a-z0-9-]+)+)/giu,
    (_full, local: string, domain: string) =>
      `${local}@${domain.replace(/\s*(?:\[dot\]|\(dot\)|\{dot\})\s*/giu, '.').replace(/\s*\.\s*/g, '.')}`,
  );
}

function extractRankedContacts(
  description: string,
  source: string,
  basePriority = 2,
): RankedContact[] {
  const candidates = new Map<string, RankedContact>();
  let order = 0;
  let prevNonEmptyLine = '';

  for (const rawLine of description.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    const normalizedLine = normalizeObfuscatedEmails(line);
    const contextHit =
      BUSINESS_CONTEXT_PATTERN.test(normalizedLine) ||
      BUSINESS_CONTEXT_PATTERN.test(prevNonEmptyLine);

    for (const match of normalizedLine.matchAll(
      /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/giu,
    )) {
      const parsed = outreachEmail.safeParse(match[0]);
      if (!parsed.success || !isUsableCreatorEmail(parsed.data)) continue;
      const local = parsed.data.slice(0, parsed.data.indexOf('@'));
      const priority =
        contextHit || BUSINESS_LOCAL_PATTERN.test(local)
          ? basePriority + 1
          : basePriority;
      const excerpt = (
        !BUSINESS_CONTEXT_PATTERN.test(line) &&
        BUSINESS_CONTEXT_PATTERN.test(prevNonEmptyLine)
          ? `${prevNonEmptyLine} ${line}`
          : line
      ).slice(0, 250);
      const existing = candidates.get(parsed.data);
      if (!existing || priority > existing.priority) {
        candidates.set(parsed.data, {
          email: parsed.data,
          source,
          excerpt,
          priority,
          order: existing?.order ?? order++,
        });
      }
    }
    prevNonEmptyLine = line;
  }

  return [...candidates.values()];
}

export function publicContactsFromDescription(
  description: string,
  source: string,
): PublicContactSuggestion[] {
  return mergeRankedContacts([extractRankedContacts(description, source, 2)]);
}

export function publicContactsFromHtml(
  html: string,
  source: string,
): PublicContactSuggestion[] {
  const $ = load(html);
  const mailtoList: RankedContact[] = [];
  let order = 0;
  $('a[href^="mailto:" i]').each((_idx, el) => {
    const href = $(el).attr('href') ?? '';
    const rawAddress = href
      .replace(/^mailto:/i, '')
      .split('?')[0]
      ?.trim();
    if (!rawAddress) return;
    let decoded = rawAddress;
    try {
      decoded = decodeURIComponent(rawAddress);
    } catch {
      // keep rawAddress
    }
    for (const part of decoded.split(/[,;]/)) {
      const parsed = outreachEmail.safeParse(part.trim());
      if (!parsed.success || !isUsableCreatorEmail(parsed.data)) continue;
      const label = $(el).text().replace(/\s+/g, ' ').trim();
      mailtoList.push({
        email: parsed.data,
        source,
        excerpt: (label ? `${label}: ${parsed.data}` : parsed.data).slice(
          0,
          250,
        ),
        priority: 3,
        order: order++,
      });
    }
  });

  $('script,style,noscript,svg').remove();
  const body = $('body');
  body.find('br').replaceWith('\n');
  body.find('p,div,section,article,li,h1,h2,h3,h4,tr,a,span').append('\n');
  const text = body.text().slice(0, 60000);
  const textList = extractRankedContacts(text, source, 1);

  return mergeRankedContacts([mailtoList, textList]);
}

export function extractExternalBioUrls(texts: string[], limit = 3): string[] {
  const scored = new Map<
    string,
    { url: string; score: number; order: number }
  >();
  let order = 0;
  for (const text of texts) {
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/giu)) {
      const raw = match[0].replace(/[).,;!?'"\]}>]+$/u, '');
      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        continue;
      }
      if (
        !['http:', 'https:'].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password ||
        !parsed.hostname.includes('.')
      )
        continue;
      if (matchesDomainSet(parsed.hostname, SKIPPED_EXTERNAL_DOMAINS)) continue;
      if (
        /\.(?:jpg|jpeg|png|gif|webp|svg|pdf|mp4|mov|zip|xml|json)$/i.test(
          parsed.pathname,
        )
      )
        continue;

      const isHub = matchesDomainSet(parsed.hostname, LINK_HUB_DOMAINS);
      const isContactPath =
        /\/(?:contact|about|collab|work|business|inquir)/i.test(
          parsed.pathname,
        );
      const isRoot = parsed.pathname === '/' || parsed.pathname === '';
      const score = isHub ? 3 : isContactPath ? 3 : isRoot ? 2 : 1;
      const normalized = parsed.href;
      const existing = scored.get(normalized);
      if (!existing || score > existing.score) {
        scored.set(normalized, {
          url: normalized,
          score,
          order: existing?.order ?? order++,
        });
      }
    }
  }
  return [...scored.values()]
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map((item) => item.url);
}

export function extractContactSubpageUrls(
  html: string,
  baseUrl: string,
  limit = 2,
): string[] {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return [];
  }
  const $ = load(html);
  const scored = new Map<
    string,
    { url: string; score: number; order: number }
  >();
  let order = 0;
  $('a[href]').each((_idx, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (
      !href ||
      href.startsWith('#') ||
      /^(?:mailto:|tel:|javascript:)/i.test(href)
    )
      return;
    let resolved: URL;
    try {
      resolved = new URL(href, base);
    } catch {
      return;
    }
    if (
      resolved.origin !== base.origin ||
      !['http:', 'https:'].includes(resolved.protocol)
    )
      return;
    resolved.hash = '';
    const normalized = resolved.href;
    if (normalized === base.href) return;
    if (
      /\.(?:jpg|jpeg|png|gif|webp|svg|pdf|mp4|mov|zip|xml|json)$/i.test(
        resolved.pathname,
      )
    )
      return;
    const label = $(el).text().replace(/\s+/g, ' ').trim();
    const pathHit =
      /\/(?:contact|contact-us|get-in-touch|inquir|collab|sponsor|booking|business|work-with|about|press|media)/i.test(
        resolved.pathname,
      );
    const textHit =
      /\b(?:contact|inquir(?:y|ies)|collab(?:oration)?|sponsor|booking|business|work\s+with|about|press|media)\b|联系|聯繫|合作|商务|商務|关于|關於/iu.test(
        label,
      );
    if (!pathHit && !textHit) return;
    const score = /contact|inquir|collab|sponsor|booking|business/i.test(
      resolved.pathname + ' ' + label,
    )
      ? 3
      : 2;
    const existing = scored.get(normalized);
    if (!existing || score > existing.score) {
      scored.set(normalized, {
        url: normalized,
        score,
        order: existing?.order ?? order++,
      });
    }
  });
  return [...scored.values()]
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map((item) => item.url);
}

export function pickBestPublicContact(
  contacts: PublicContactSuggestion[],
): PublicContactSuggestion | undefined {
  return contacts[0];
}

function youtubeRequest(key: string | undefined) {
  key = key?.trim();
  if (!key) throw new Error('尚未配置 YouTube 数据源，请联系管理员');

  const apiKey = key;
  return async (endpoint: string, params: Record<string, string>) => {
    const url = new URL(`https://www.googleapis.com/youtube/v3/${endpoint}`);
    url.search = new URLSearchParams(params).toString();
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { 'X-Goog-Api-Key': apiKey },
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new Error('YouTube 请求超时或连接失败，请稍后重试');
    }
    if (response.status === 403 || response.status === 429)
      throw new Error('YouTube 请求受限，请检查 API 密钥和搜索配额');
    if (!response.ok) throw new Error('YouTube 数据源暂不可用');
    return response.json().catch(() => {
      throw new Error('YouTube 返回了无法读取的数据');
    });
  };
}

export type YouTubeSearchHit = Omit<YouTubeCandidate, 'token'> & {
  publicContacts: PublicContactSuggestion[];
};

export type YouTubeSearchPageResult = {
  items: YouTubeSearchHit[];
  rawChannelCount: number;
  nextPageToken?: string;
};

export async function searchYouTubePage(
  key: string | undefined,
  keyword: string,
  options?: {
    pageToken?: string;
    order?: 'relevance' | 'date';
    skipChannelIds?: ReadonlySet<string>;
  },
): Promise<YouTubeSearchPageResult> {
  const request = youtubeRequest(key);
  const search = searchResponse.safeParse(
    await request('search', {
      part: 'snippet',
      type: 'video',
      q: keyword,
      maxResults: '50',
      ...(options?.order ? { order: options.order } : {}),
      ...(options?.pageToken ? { pageToken: options.pageToken } : {}),
    }),
  );
  if (!search.success) throw new Error('YouTube 搜索结果格式异常');

  const allPageChannels = new Set<string>();
  const videos = new Map<
    string,
    z.infer<typeof searchResponse>['items'][number]
  >();
  for (const video of search.data.items) {
    allPageChannels.add(video.snippet.channelId);
    if (options?.skipChannelIds?.has(video.snippet.channelId)) continue;
    if (!videos.has(video.snippet.channelId)) {
      videos.set(video.snippet.channelId, video);
    }
  }
  if (!videos.size) {
    return {
      items: [],
      rawChannelCount: allPageChannels.size,
      nextPageToken: search.data.nextPageToken,
    };
  }

  const channelIds = [...videos.keys()];
  const videoIds = [...videos.values()].map((item) => item.id.videoId);
  const [channelsRaw, videosRaw] = await Promise.all([
    request('channels', {
      part: 'snippet,statistics',
      id: channelIds.join(','),
    }),
    request('videos', {
      part: 'snippet',
      id: videoIds.join(','),
    }).catch(() => ({ items: [] })),
  ]);

  const channels = channelsResponse.safeParse(channelsRaw);
  if (!channels.success) throw new Error('YouTube 频道详情格式异常');
  const videoDetails = videosResponse.safeParse(videosRaw);
  const videoDescById = new Map<string, string>(
    videoDetails.success
      ? videoDetails.data.items.map((item) => [
          item.id,
          item.snippet.description ?? '',
        ])
      : [],
  );

  const collectedAt = new Date().toISOString();
  const items = channels.data.items.flatMap((channel): YouTubeSearchHit[] => {
    const video = videos.get(channel.id);
    if (!video) return [];
    const name = channel.snippet.title
      .replaceAll('\0', '')
      .trim()
      .slice(0, 200);
    const country = normalizeCountryCode(channel.snippet.country);
    const defaultLanguage = channel.snippet.defaultLanguage?.trim() || null;
    const source = {
      channelId: channel.id,
      videoId: video.id.videoId,
      videoTitle: video.snippet.title.replaceAll('\0', '').slice(0, 200),
      keyword,
      collectedAt,
      subscribers: channel.statistics.hiddenSubscriberCount
        ? null
        : (channel.statistics.subscriberCount ?? null),
      country,
      defaultLanguage,
    };
    const channelDesc = channel.snippet.description ?? '';
    const videoDesc = videoDescById.get(video.id.videoId) ?? '';
    const creatorType = inferCreatorType({
      name,
      description: channelDesc,
      videoTitle: source.videoTitle,
      keyword,
    });
    const publicContacts = mergeRankedContacts([
      extractRankedContacts(
        channelDesc,
        `https://www.youtube.com/channel/${channel.id}/about`,
        2,
      ),
      extractRankedContacts(
        videoDesc,
        `https://www.youtube.com/watch?v=${video.id.videoId}`,
        2,
      ),
    ]);
    return [{ name, source, country, creatorType, publicContacts }];
  });

  return {
    items,
    rawChannelCount: allPageChannels.size,
    nextPageToken: search.data.nextPageToken,
  };
}

export async function searchYouTube(
  key: string | undefined,
  keyword: string,
  options?: { maxPages?: number },
): Promise<YouTubeSearchHit[]> {
  const maxPages = Math.max(1, Math.min(5, Math.floor(options?.maxPages ?? 1)));
  const seen = new Set<string>();
  const hits: YouTubeSearchHit[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const result = await searchYouTubePage(key, keyword, {
      pageToken,
      skipChannelIds: seen,
    });
    for (const item of result.items) {
      seen.add(item.source.channelId);
      hits.push(item);
    }
    pageToken = result.nextPageToken;
    if (!pageToken || result.rawChannelCount === 0) break;
  }

  return hits;
}

export type CollectedDiscoveryCreator = {
  name: string;
  source: YouTubeSearchHit['source'];
  country?: string | null;
  creatorType?: string | null;
  contact: PublicContactSuggestion | null;
};

export type YouTubeChannelProfile = {
  channelId: string;
  title: string;
  description: string;
  country: string | null;
  defaultLanguage: string | null;
};

export async function fetchYouTubeChannelProfiles(
  key: string | undefined,
  channelIds: string[],
): Promise<Map<string, YouTubeChannelProfile>> {
  const uniqueIds = [
    ...new Set(channelIds.filter((id) => /^UC[\w-]{22}$/.test(id))),
  ];
  const result = new Map<string, YouTubeChannelProfile>();
  if (!uniqueIds.length) return result;
  const request = youtubeRequest(key);
  for (let offset = 0; offset < uniqueIds.length; offset += 50) {
    const chunk = uniqueIds.slice(offset, offset + 50);
    const raw = await request('channels', {
      part: 'snippet',
      id: chunk.join(','),
    });
    const parsed = z
      .object({
        items: z
          .array(
            z.object({
              id: channelId,
              snippet: z.object({
                title: z.string(),
                description: z.string().optional(),
                country: z.string().optional(),
                defaultLanguage: z.string().optional(),
              }),
            }),
          )
          .default([]),
      })
      .safeParse(raw);
    if (!parsed.success) continue;
    for (const item of parsed.data.items) {
      result.set(item.id, {
        channelId: item.id,
        title: item.snippet.title.replaceAll('\0', '').trim(),
        description: item.snippet.description ?? '',
        country: normalizeCountryCode(item.snippet.country),
        defaultLanguage: item.snippet.defaultLanguage?.trim() || null,
      });
    }
  }
  return result;
}

export async function collectYouTubeCreatorsUntilTarget(options: {
  targetCount: number;
  minSubscribers: number;
  requireEmail: boolean;
  existingChannelIds: ReadonlySet<string>;
  maxPages?: number;
  cursor?: {
    order: 'relevance' | 'date';
    pageToken?: string;
    emptyPages: number;
  };
  fetchPage: (params: {
    pageToken?: string;
    order: 'relevance' | 'date';
    skipChannelIds: ReadonlySet<string>;
  }) => Promise<YouTubeSearchPageResult>;
  deepLookupContacts: (
    channelId: string,
    videoId: string,
  ) => Promise<PublicContactSuggestion[]>;
}): Promise<{
  creators: CollectedDiscoveryCreator[];
  found: number;
  pagesSearched: number;
  cursor: NonNullable<typeof options.cursor>;
  exhausted: boolean;
}> {
  const targetCount = Math.max(1, Math.floor(options.targetCount));
  const maxPages = Math.max(
    1,
    Math.min(12, Math.floor(options.maxPages ?? 10)),
  );
  const seenChannelIds = new Set<string>(options.existingChannelIds);
  const collected: CollectedDiscoveryCreator[] = [];

  let found = 0;
  let pagesSearched = 0;
  let order = options.cursor?.order ?? 'relevance';
  let pageToken = options.cursor?.pageToken;
  let consecutiveEmptyNewPages = options.cursor?.emptyPages ?? 0;
  let exhausted = false;

  while (pagesSearched < maxPages && collected.length < targetCount) {
    const page = await options.fetchPage({
      pageToken,
      order,
      skipChannelIds: seenChannelIds,
    });
    pagesSearched++;

    for (const item of page.items) {
      seenChannelIds.add(item.source.channelId);
    }
    found += page.items.length;

    if (page.items.length === 0) {
      consecutiveEmptyNewPages++;
    } else {
      consecutiveEmptyNewPages = 0;
    }

    const eligible = page.items.filter(
      ({ source }) =>
        options.minSubscribers === 0 ||
        (source.subscribers !== null &&
          Number(source.subscribers) >= options.minSubscribers),
    );

    for (const item of eligible) {
      if (collected.length >= targetCount) break;
      let best = pickBestPublicContact(item.publicContacts);
      if (!best) {
        try {
          const deeper = await options.deepLookupContacts(
            item.source.channelId,
            item.source.videoId,
          );
          best = pickBestPublicContact(deeper);
        } catch {
          // fail-soft on deep lookup
        }
      }
      if (options.requireEmail && !best) continue;
      collected.push({
        name: item.name,
        source: item.source,
        country: item.country ?? item.source.country ?? null,
        creatorType: item.creatorType ?? null,
        contact: best ?? null,
      });
    }

    if (
      page.nextPageToken &&
      page.rawChannelCount > 0 &&
      consecutiveEmptyNewPages < 2
    ) {
      pageToken = page.nextPageToken;
    } else if (order === 'relevance') {
      order = 'date';
      pageToken = undefined;
      consecutiveEmptyNewPages = 0;
    } else {
      exhausted = true;
      break;
    }
  }

  return {
    creators: collected,
    found,
    pagesSearched,
    cursor: { order, pageToken, emptyPages: consecutiveEmptyNewPages },
    exhausted,
  };
}

export async function discoverYouTubeContacts(
  key: string | undefined,
  id: string,
  options?: {
    videoId?: string;
    scanExternalLinks?: boolean;
  },
): Promise<PublicContactSuggestion[]> {
  const channel = channelId.parse(id);
  const request = youtubeRequest(key);
  const payload = await request('channels', {
    part: 'snippet,contentDetails',
    id: channel,
  });
  const result = z
    .object({
      items: z
        .array(
          z.object({
            id: channelId,
            snippet: z.object({
              description: z.string().max(16000).optional(),
            }),
            contentDetails: z
              .object({
                relatedPlaylists: z
                  .object({
                    uploads: z.string().optional(),
                  })
                  .optional(),
              })
              .optional(),
          }),
        )
        .max(1),
    })
    .safeParse(payload);
  if (!result.success) throw new Error('YouTube 频道简介格式异常');
  const item = result.data.items.find((row) => row.id === channel);
  if (!item) return [];

  const channelDesc = item.snippet.description ?? '';
  const rankedLists: RankedContact[][] = [
    extractRankedContacts(
      channelDesc,
      `https://www.youtube.com/channel/${channel}/about`,
      2,
    ),
  ];
  const allDescriptions: string[] = [channelDesc];

  // Collect matched video + up to 5 latest channel uploads to scan full video descriptions
  const videoIdSet = new Set<string>();
  if (options?.videoId && videoIdSchema.safeParse(options.videoId).success) {
    videoIdSet.add(options.videoId);
  }
  const uploadsId = item.contentDetails?.relatedPlaylists?.uploads;
  if (uploadsId) {
    try {
      const playlistRaw = await request('playlistItems', {
        part: 'contentDetails',
        playlistId: uploadsId,
        maxResults: '5',
      });
      const playlistParsed = playlistItemsResponse.safeParse(playlistRaw);
      if (playlistParsed.success) {
        for (const entry of playlistParsed.data.items) {
          videoIdSet.add(entry.contentDetails.videoId);
        }
      }
    } catch {
      // fail-soft if uploads playlist is private or unavailable
    }
  }

  if (videoIdSet.size > 0) {
    try {
      const videosRaw = await request('videos', {
        part: 'snippet',
        id: [...videoIdSet].slice(0, 6).join(','),
      });
      const videosParsed = videosResponse.safeParse(videosRaw);
      if (videosParsed.success) {
        for (const video of videosParsed.data.items) {
          const desc = video.snippet.description ?? '';
          if (!desc) continue;
          allDescriptions.push(desc);
          rankedLists.push(
            extractRankedContacts(
              desc,
              `https://www.youtube.com/watch?v=${video.id}`,
              2,
            ),
          );
        }
      }
    } catch {
      // fail-soft on video description lookup
    }
  }

  const fromYouTube = mergeRankedContacts(rankedLists);
  if (fromYouTube.length > 0 || options?.scanExternalLinks === false) {
    return fromYouTube;
  }

  // Fallback: inspect up to 3 public external bio / website links mentioned in descriptions
  const externalUrls = extractExternalBioUrls(allDescriptions, 3);
  for (const url of externalUrls) {
    try {
      const html = await fetchHtml(url, AbortSignal.timeout(4500));
      const contacts = publicContactsFromHtml(html, url);
      if (contacts.length > 0) {
        return contacts;
      }
      const parsedUrl = new URL(url);
      if (!matchesDomainSet(parsedUrl.hostname, LINK_HUB_DOMAINS)) {
        const subpages = extractContactSubpageUrls(html, url, 2);
        for (const subUrl of subpages) {
          try {
            const subHtml = await fetchHtml(subUrl, AbortSignal.timeout(4000));
            const subContacts = publicContactsFromHtml(subHtml, subUrl);
            if (subContacts.length > 0) {
              return subContacts;
            }
          } catch {
            // ignore unreachable subpage
          }
        }
      }
    } catch {
      // ignore unreachable, blocked, or non-public URLs
    }
  }

  return [];
}
