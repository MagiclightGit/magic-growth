import { z } from 'zod';
import { productId } from './products.js';

// Drop tracking parameters and never pass user-controlled options to the downloader.
export function tiktokLink(value: string) {
  const match =
    /^(https:\/\/(?:(?:www\.|m\.)?tiktok\.com\/(?:@[a-zA-Z0-9_.]{1,32}\/video\/\d{15,22}|t\/[a-zA-Z0-9_-]{5,32})|v[mt]\.tiktok\.com\/[a-zA-Z0-9_-]{5,32}))\/?(?:[?#][^\s]*)?$/.exec(
      value.trim(),
    );
  return match?.[1];
}
export function publicVideoLink(value: string) {
  const raw = value.trim();
  if (
    raw.length > 2048 ||
    !/^https:\/\/(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}\/[^\s\\?#][^\s\\]*$/i.test(
      raw,
    ) ||
    /[\p{Cc}]/u.test(raw)
  )
    return;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return;
  }
  const host = url.hostname;
  if (/(?:^|\.)tiktok\.com$/.test(host)) return tiktokLink(raw);
  if (!/(?:^|\.)instagram\.com$/.test(host)) {
    if (
      /(?:instagram|tiktok)\.com\.|\.(?:local|internal|localhost|invalid|test|example)$/.test(
        host,
      )
    )
      return;
    if (url.pathname === '/') return;
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.*|fbclid|gclid|igshid)$/i.test(key))
        url.searchParams.delete(key);
    }
    if (/(?:^|\.)youtube\.com$/.test(host) || host === 'youtu.be') {
      const id =
        host === 'youtu.be'
          ? url.pathname.slice(1)
          : url.pathname === '/watch'
            ? url.searchParams.get('v')
            : /^\/(?:shorts|embed|live)\/([\w-]{11})\/?$/.exec(
                url.pathname,
              )?.[1];
      if (!id || !/^[\w-]{11}$/.test(id)) return;
      return `https://www.youtube.com/watch?v=${id}`;
    }
    return url.href.length <= 2048 ? url.href : undefined;
  }
  const instagram =
    /^https:\/\/(?:www\.|m\.)?instagram\.com\/(?:(?!share\/)[a-zA-Z0-9_][a-zA-Z0-9_.]{0,29}\/)?(reels?|p|tv)\/([a-zA-Z0-9_-]{5,32})\/?(?:[?#][^\s]*)?$/.exec(
      value.trim(),
    );
  if (!instagram) return;
  const [, kind, code] = instagram;
  if (code === 'audio') return;
  return `https://www.instagram.com/${kind === 'reels' ? 'reel' : kind}/${code}/`;
}

export const tiktokImportInput = z.strictObject({
  product: productId,
  link: z
    .string()
    .trim()
    .max(2048)
    .transform((value) => publicVideoLink(value) ?? '')
    .pipe(z.string().min(1, '请粘贴单条公开视频的 HTTPS 链接')),
  start: z.number().int().min(0).max(299).default(0),
  seconds: z.number().int().min(1).max(60).default(60),
});
export type TikTokInput = z.infer<typeof tiktokImportInput>;
export type ImportedClip = {
  url: string;
  duration: number;
  width: number;
  height: number;
  size: number;
};
export type TikTokTask = TikTokInput & {
  id: string;
  status: 'queued' | 'running' | 'ready' | 'failed';
  clip: ImportedClip | null;
  error: string | null;
};
