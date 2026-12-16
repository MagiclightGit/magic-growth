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
export const tiktokImportInput = z.strictObject({
  product: productId,
  link: z
    .string()
    .trim()
    .max(2048)
    .transform((v) => tiktokLink(v) ?? '')
    .pipe(z.string().min(1, '请粘贴 TikTok 单条视频链接')),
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
