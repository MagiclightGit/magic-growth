import { z } from 'zod';

export const FEEDBACK_MAX_TEXT = 3000;
export const FEEDBACK_MAX_IMAGES = 3;
export const FEEDBACK_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const FEEDBACK_MAX_TOTAL_BYTES = 7 * 1024 * 1024;
export const FEEDBACK_ALLOWED_MIME = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export const feedbackImageInput = z.object({
  mimeType: z.enum(FEEDBACK_ALLOWED_MIME, {
    error: '仅支持 PNG、JPEG、WebP 截图',
  }),
  dataBase64: z.string().min(1, '截图数据不能为空'),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(FEEDBACK_MAX_IMAGE_BYTES, '单张截图不能超过 2MB'),
});

export const feedbackInput = z
  .object({
    text: z
      .string()
      .trim()
      .min(2, '请填写反馈内容（至少 2 个字符）')
      .max(FEEDBACK_MAX_TEXT, `反馈内容不能超过 ${FEEDBACK_MAX_TEXT} 字`),
    page: z.string().trim().max(60, '页面标识不能超过 60 字').default(''),
    images: z
      .array(feedbackImageInput)
      .max(FEEDBACK_MAX_IMAGES, `最多上传 ${FEEDBACK_MAX_IMAGES} 张截图`)
      .default([]),
  })
  .refine(
    (value) =>
      value.images.reduce((sum, img) => sum + img.sizeBytes, 0) <=
      FEEDBACK_MAX_TOTAL_BYTES,
    '截图总大小不能超过 7MB',
  );
export type FeedbackInput = z.infer<typeof feedbackInput>;

export interface FeedbackImageSummary {
  id: string;
  mimeType: string;
  sizeBytes: number;
}

export interface FeedbackItem {
  id: string;
  userId: string | null;
  authorName: string;
  authorEmail: string;
  page: string;
  text: string;
  images: FeedbackImageSummary[];
  createdAt: string;
}

export interface FeedbackPage {
  items: FeedbackItem[];
  nextCursor: string | null;
}
