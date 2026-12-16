import { z } from 'zod';
export const env = z
  .object({
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url(),
    WEB_ORIGIN: z.url(),
    API_PORT: z.coerce.number().default(3001),
    API_HOST: z.string().default('127.0.0.1'),
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_BASE_URL: z.union([z.url(), z.literal('')]).optional(),
    RESEARCH_MODEL: z.string().optional(),
    GMAIL_OAUTH_CLIENT_ID: z.string().optional(),
    GMAIL_OAUTH_CLIENT_SECRET: z.string().optional(),
    VIDEO_PROVIDER_BASE_URL: z.union([z.url(), z.literal('')]).optional(),
    VIDEO_PROVIDER_API_KEY: z.string().optional(),
    VIDEO_PROVIDER_WEBHOOK_SECRET: z.string().optional(),
    MEDIA_STORAGE_BASE_URL: z.union([z.url(), z.literal('')]).optional(),
    MEDIA_STORAGE_API_KEY: z.string().optional(),
    BUNDLE_SOCIAL_API_KEY: z.string().optional(),
  })
  .parse(process.env);
