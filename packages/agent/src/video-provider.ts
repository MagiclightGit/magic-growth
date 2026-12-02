import { createHmac, timingSafeEqual } from 'node:crypto';
import type { StudioAngle, StudioSegment } from '@guangmo/contracts';

export interface VideoProviderConfig {
  baseUrl?: string;
  apiKey?: string;
  webhookSecret?: string;
  mediaStorageBaseUrl?: string;
  mediaStorageApiKey?: string;
}

export interface VideoRenderSubmitRequest {
  idempotencyKey: string;
  title: string;
  angle: StudioAngle;
  script: string;
  segments: StudioSegment[];
  canvasBinding: string;
  variables: string[];
  durationSec: number;
  editRequest?: string | null;
  editScene?: string | null;
  callbackUrl?: string;
}

export interface VideoRenderSubmitResponse {
  providerTaskId: string;
  status: 'queued' | 'rendering' | 'succeeded' | 'failed';
  estimatedCostCents: number;
  mediaUrl?: string | null;
  coverUrl?: string | null;
  durationSec?: number | null;
  actualCostCents?: number | null;
  billingRef?: string | null;
  error?: string | null;
}

export interface VideoRenderQueryResponse {
  providerTaskId: string;
  status: 'queued' | 'rendering' | 'succeeded' | 'failed';
  mediaUrl: string | null;
  coverUrl: string | null;
  durationSec: number | null;
  actualCostCents: number | null;
  billingRef: string | null;
  error: string | null;
}

export class VideoProviderTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VideoProviderTimeoutError';
  }
}

export function isVideoProviderConfigured(config: VideoProviderConfig) {
  return Boolean(config.baseUrl?.trim() && config.apiKey?.trim());
}

export function isMediaStorageConfigured(config: VideoProviderConfig) {
  return Boolean(config.mediaStorageBaseUrl?.trim());
}

export async function submitVideoRender(
  config: VideoProviderConfig,
  payload: VideoRenderSubmitRequest,
): Promise<VideoRenderSubmitResponse> {
  if (!isVideoProviderConfigured(config)) {
    throw new Error(
      '外部视频生成服务尚未配置（请配置 VIDEO_PROVIDER_BASE_URL 与 VIDEO_PROVIDER_API_KEY）',
    );
  }
  const endpoint = `${config.baseUrl!.replace(/\/+$/, '')}/jobs`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
        'idempotency-key': payload.idempotencyKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    ) {
      throw new VideoProviderTimeoutError(
        '提交外部视频渲染超时，已转入“结果待确认”，将先查询原任务状态避免重复扣费',
      );
    }
    throw error;
  }
  const body = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  if (!response.ok) {
    const message =
      typeof body.message === 'string'
        ? body.message
        : `视频生成服务返回 HTTP ${response.status}`;
    throw new Error(message);
  }
  const providerTaskId = String(
    body.providerTaskId ?? body.taskId ?? body.id ?? '',
  );
  if (!providerTaskId) {
    throw new Error('视频生成服务未返回有效的任务 ID');
  }
  const status = String(body.status ?? 'queued');
  return {
    providerTaskId,
    status:
      status === 'succeeded' ||
      status === 'failed' ||
      status === 'rendering' ||
      status === 'queued'
        ? status
        : 'queued',
    estimatedCostCents:
      typeof body.estimatedCostCents === 'number'
        ? Math.max(0, Math.round(body.estimatedCostCents))
        : 0,
    mediaUrl: typeof body.mediaUrl === 'string' ? body.mediaUrl : null,
    coverUrl: typeof body.coverUrl === 'string' ? body.coverUrl : null,
    durationSec:
      typeof body.durationSec === 'number'
        ? Math.round(body.durationSec)
        : null,
    actualCostCents:
      typeof body.actualCostCents === 'number'
        ? Math.max(0, Math.round(body.actualCostCents))
        : null,
    billingRef: typeof body.billingRef === 'string' ? body.billingRef : null,
    error: typeof body.error === 'string' ? body.error : null,
  };
}

export async function queryVideoRender(
  config: VideoProviderConfig,
  providerTaskId: string,
): Promise<VideoRenderQueryResponse> {
  if (!isVideoProviderConfigured(config)) {
    throw new Error('外部视频生成服务尚未配置');
  }
  const endpoint = `${config.baseUrl!.replace(/\/+$/, '')}/jobs/${encodeURIComponent(providerTaskId)}`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: {
      authorization: `Bearer ${config.apiKey}`,
    },
    signal: AbortSignal.timeout(15000),
  });
  const body = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  if (!response.ok) {
    throw new Error(
      typeof body.message === 'string'
        ? body.message
        : `查询视频任务失败（HTTP ${response.status}）`,
    );
  }
  const status = String(body.status ?? 'rendering');
  return {
    providerTaskId,
    status:
      status === 'succeeded' ||
      status === 'failed' ||
      status === 'rendering' ||
      status === 'queued'
        ? status
        : 'rendering',
    mediaUrl: typeof body.mediaUrl === 'string' ? body.mediaUrl : null,
    coverUrl: typeof body.coverUrl === 'string' ? body.coverUrl : null,
    durationSec:
      typeof body.durationSec === 'number'
        ? Math.round(body.durationSec)
        : null,
    actualCostCents:
      typeof body.actualCostCents === 'number'
        ? Math.max(0, Math.round(body.actualCostCents))
        : null,
    billingRef: typeof body.billingRef === 'string' ? body.billingRef : null,
    error: typeof body.error === 'string' ? body.error : null,
  };
}

export function verifyVideoWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string | undefined,
) {
  if (!secret || !signatureHeader) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const provided = signatureHeader.replace(/^sha256=/i, '').trim();
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
}

export function resolveDownloadUrl(
  config: VideoProviderConfig,
  mediaUrl: string | null,
): { url: string | null; signed: boolean } {
  if (!mediaUrl) return { url: null, signed: false };
  if (
    config.mediaStorageBaseUrl &&
    config.mediaStorageApiKey &&
    mediaUrl.startsWith(config.mediaStorageBaseUrl)
  ) {
    const expires = Math.floor(Date.now() / 1000) + 900;
    const url = new URL(mediaUrl);
    url.searchParams.set('expires', String(expires));
    const sig = createHmac('sha256', config.mediaStorageApiKey)
      .update(`${url.pathname}:${expires}`)
      .digest('hex');
    url.searchParams.set('sig', sig);
    return { url: url.toString(), signed: true };
  }
  return { url: mediaUrl, signed: false };
}
