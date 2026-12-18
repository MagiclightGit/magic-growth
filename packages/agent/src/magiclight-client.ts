import { randomUUID } from 'node:crypto';
import type {
  MagicLightCloneConfig,
  MagicLightModelOption,
  MagicLightRegion,
  StudioCloneCreateInput,
  StudioCloneGenerateInput,
  StudioCloneProductImage,
  StudioCloneResult,
  StudioCloneUpdateScriptInput,
  StudioQcReport,
} from '@guangmo/contracts';

export class MagicLightAuthError extends Error {
  constructor(
    message = 'MagicLight 授权已过期，请重新刷新或更新专属账号 Token',
  ) {
    super(message);
    this.name = 'MagicLightAuthError';
  }
}

export class MagicLightApiError extends Error {
  constructor(
    message: string,
    readonly code?: number | string,
  ) {
    super(message);
    this.name = 'MagicLightApiError';
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  video_clone_member_required:
    'MagicLight 专属账号需要开通 VIP 会员后才能生成成片',
  video_clone_video_url_invalid:
    '视频地址不受 MagicLight 支持，请通过本地上传或使用 MagicLight CDN 链接',
  video_clone_trim_invalid: '截取片段时间范围无效（须大于 0 且不超过 60 秒）',
  video_clone_language_invalid: '目标口播语言不受支持',
  video_clone_not_ready: '拆解尚未完成，请等待拆解就绪后再操作',
  video_clone_generation_busy: '当前任务已有视频正在生成中，请等待完成',
  video_clone_generation_invalid: '生成参数（模型/比例/时长）与账号配置不匹配',
  video_clone_image_invalid: '商品图片地址无效，请先上传至 MagicLight 存储',
  video_clone_identify_failed: 'AI 未能从该商品图识别出商品名称或卖点',
  result_asset_image_missing: '存在已标记为 provided 但缺少对应商品图的资产',
};

function friendlyError(raw: string): string {
  const trimmed = raw.trim();
  return ERROR_MESSAGES[trimmed] ?? (trimmed || 'MagicLight 接口请求失败');
}

export function normalizeMagicLightBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  return trimmed.replace(/\/api$/i, '');
}

export function defaultMagicLightCdnHost(region: MagicLightRegion): string {
  return region === 'cn'
    ? 'https://cdnvc.brmgo.cn'
    : 'https://cdn2-static.magiclight.ai';
}

type ResultEnvelope<T> = {
  code?: number;
  isOk?: boolean;
  msg?: string;
  message?: string;
  data?: T;
};

export async function requestMagicLight<T>(
  baseUrl: string,
  path: string,
  options: {
    method?: 'GET' | 'POST';
    accessToken?: string;
    body?: unknown;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const root = normalizeMagicLightBaseUrl(baseUrl);
  const url = `${root}${path.startsWith('/') ? path : `/${path}`}`;
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.accessToken
        ? { Authorization: `Bearer ${options.accessToken}` }
        : {}),
      ...(options.body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(options.timeoutMs ?? 25000),
  }).catch((error: unknown) => {
    throw new MagicLightApiError(
      error instanceof Error && error.name === 'TimeoutError'
        ? '连接 MagicLight 服务超时，请稍后重试'
        : '无法连接到 MagicLight 服务，请检查 API 地址与网络连通性',
    );
  });

  if (response.status === 401) {
    throw new MagicLightAuthError();
  }

  const rawText = await response.text();
  let parsed: ResultEnvelope<T> | null;
  try {
    parsed = rawText ? (JSON.parse(rawText) as ResultEnvelope<T>) : null;
  } catch {
    if (!response.ok) {
      throw new MagicLightApiError(
        `MagicLight 返回 HTTP ${response.status}`,
        response.status,
      );
    }
    throw new MagicLightApiError('MagicLight 返回了非 JSON 响应');
  }

  if (parsed?.code === 401) {
    throw new MagicLightAuthError(parsed.msg || parsed.message);
  }
  if (
    !response.ok ||
    parsed?.isOk === false ||
    (path.startsWith('/api/animated-image/') && parsed?.code !== 200)
  ) {
    const rawMsg =
      parsed?.msg ||
      parsed?.message ||
      `MagicLight 请求失败（HTTP ${response.status}）`;
    throw new MagicLightApiError(
      friendlyError(rawMsg),
      parsed?.code ?? response.status,
    );
  }
  if (parsed && 'data' in parsed) {
    return parsed.data as T;
  }
  return parsed as unknown as T;
}

export type MagicLightTokenBundle = {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
};

export async function refreshMagicLightToken(
  baseUrl: string,
  refreshToken: string,
): Promise<MagicLightTokenBundle> {
  const data = await requestMagicLight<Record<string, unknown>>(
    baseUrl,
    '/api/user/refresh-token',
    {
      method: 'POST',
      body: { token: refreshToken },
      timeoutMs: 15000,
    },
  );
  const accessToken = String(
    data?.accessToken ?? data?.access_token ?? '',
  ).trim();
  const nextRefresh = String(
    data?.refreshToken ?? data?.refresh_token ?? refreshToken,
  ).trim();
  const expiresIn = Number(data?.expiresIn ?? data?.expires_in ?? 3600);
  if (!accessToken) {
    throw new MagicLightAuthError(
      '刷新 MagicLight Token 失败：未返回 accessToken，请重新获取专属账号 refreshToken',
    );
  }
  const ttlSec =
    Number.isFinite(expiresIn) && expiresIn > 60 ? expiresIn : 3600;
  return {
    accessToken,
    refreshToken: nextRefresh || refreshToken,
    expiresAt: new Date(Date.now() + ttlSec * 1000).toISOString(),
  };
}

export type MagicLightUserInfo = {
  userId: string | null;
  name: string | null;
  email: string | null;
  isVip: boolean;
  creditBalance: number | null;
};

export async function getMagicLightUserInfo(
  baseUrl: string,
  accessToken: string,
): Promise<MagicLightUserInfo> {
  const data = await requestMagicLight<Record<string, unknown>>(
    baseUrl,
    '/api/user/info',
    {
      method: 'GET',
      accessToken,
      timeoutMs: 15000,
    },
  );
  const vipType = Number(data?.vipType ?? 0);
  const vipExpireRaw = data?.vipExpireTime;
  const vipExpireMs =
    typeof vipExpireRaw === 'string' || typeof vipExpireRaw === 'number'
      ? new Date(vipExpireRaw).getTime()
      : 0;
  const isVip =
    Boolean(data?.isVip) || (vipType > 0 && vipExpireMs > Date.now());
  const rawCredit =
    data?.credit ?? data?.credits ?? data?.totalCredit ?? data?.remainingCredit;
  const creditBalance =
    typeof rawCredit === 'number' && Number.isFinite(rawCredit)
      ? Math.round(rawCredit)
      : typeof rawCredit === 'string' &&
          rawCredit.trim() &&
          !Number.isNaN(Number(rawCredit))
        ? Math.round(Number(rawCredit))
        : null;
  return {
    userId: data?.id ? String(data.id) : null,
    name:
      typeof data?.displayName === 'string' && data.displayName.trim()
        ? data.displayName.trim()
        : typeof data?.name === 'string' && data.name.trim()
          ? data.name.trim()
          : typeof data?.nickname === 'string' && data.nickname.trim()
            ? data.nickname.trim()
            : null,
    email:
      typeof data?.email === 'string' && data.email.trim()
        ? data.email.trim()
        : null,
    isVip,
    creditBalance,
  };
}

export async function getMagicLightCloneConfig(
  baseUrl: string,
  accessToken: string,
): Promise<MagicLightCloneConfig> {
  const data = await requestMagicLight<Record<string, unknown>>(
    baseUrl,
    '/api/video-clone/config',
    {
      method: 'GET',
      accessToken,
      timeoutMs: 15000,
    },
  );
  const rawModels = Array.isArray(data?.models) ? data.models : [];
  const models: MagicLightModelOption[] = rawModels
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object',
    )
    .map((item) => ({
      id: String(item.id ?? ''),
      label: String(item.label ?? item.id ?? ''),
      durations: Array.isArray(item.durations)
        ? item.durations.map((n) => Number(n)).filter(Number.isFinite)
        : [5, 10, 15],
      ratios: Array.isArray(item.ratios)
        ? item.ratios.map(String)
        : ['9:16', '16:9'],
      resolutions: Array.isArray(item.resolutions)
        ? item.resolutions.map(String)
        : ['720'],
      creditsByDuration:
        item.creditsByDuration && typeof item.creditsByDuration === 'object'
          ? (item.creditsByDuration as Record<string, number>)
          : undefined,
    }))
    .filter((item) => Boolean(item.id));

  return {
    creditCost: Number(data?.creditCost ?? 100),
    maxDurationSec: Number(data?.maxDurationSec ?? 60),
    maxProductImages: Number(data?.maxProductImages ?? 9),
    languages: Array.isArray(data?.languages)
      ? data.languages.map(String)
      : ['en', 'zh'],
    ratios: Array.isArray(data?.ratios)
      ? data.ratios.map(String)
      : ['9:16', '16:9'],
    resolution: String(data?.resolution ?? '720p'),
    models,
  };
}

export async function uploadMagicLightCloneMedia(params: {
  remixProduct?: string;
  baseUrl: string;
  accessToken: string;
  region: MagicLightRegion;
  cdnHost: string;
  extension: string;
  contentType: string;
  buffer: Buffer;
}): Promise<{ url: string }> {
  const safeExt =
    params.extension.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const folder = params.remixProduct
    ? `video-clone/remix/${params.remixProduct}`
    : 'video-clone';
  const key = `${folder}/${randomUUID()}.${safeExt}`;
  let uploadUrl: string;
  if (params.region === 'cn') {
    const signed = await requestMagicLight<string[]>(
      params.baseUrl,
      '/api/file/sign-tos-upload-url',
      {
        method: 'POST',
        accessToken: params.accessToken,
        body: { urls: [key] },
        timeoutMs: 15000,
      },
    );
    uploadUrl = Array.isArray(signed) ? String(signed[0] ?? '') : '';
  } else {
    const signed = await requestMagicLight<string>(
      params.baseUrl,
      '/api/file/sign-cdn-upload-url',
      {
        method: 'POST',
        accessToken: params.accessToken,
        body: { url: key },
        timeoutMs: 15000,
      },
    );
    uploadUrl = typeof signed === 'string' ? signed : '';
  }
  if (!uploadUrl) {
    throw new MagicLightApiError('无法从 MagicLight 获取媒体上传签名链接');
  }

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': params.contentType || 'application/octet-stream',
    },
    body: new Uint8Array(params.buffer),
    signal: AbortSignal.timeout(180000),
  }).catch(() => {
    throw new MagicLightApiError('上传媒体文件至 MagicLight 存储失败');
  });

  if (!putRes.ok) {
    throw new MagicLightApiError(
      `上传媒体文件至 MagicLight 存储失败（HTTP ${putRes.status}）`,
      putRes.status,
    );
  }
  const cleanHost = params.cdnHost.replace(/\/+$/, '');
  return { url: `${cleanHost}/${key}` };
}

export async function identifyMagicLightProduct(
  baseUrl: string,
  accessToken: string,
  imageUrl: string,
): Promise<{ productName: string; sellingPoints: string[] }> {
  const data = await requestMagicLight<{
    productName?: string;
    sellingPoints?: string[];
  }>(baseUrl, '/api/video-clone/identify', {
    method: 'POST',
    accessToken,
    body: { imageUrl },
    timeoutMs: 30000,
  });
  return {
    productName: String(data?.productName ?? '').trim(),
    sellingPoints: Array.isArray(data?.sellingPoints)
      ? data.sellingPoints.map((s) => String(s).trim()).filter(Boolean)
      : [],
  };
}

export type MagicLightRemoteCloneDetail = {
  taskId: string;
  runStatus: 'parsing' | 'ready' | 'failed';
  stage: string | null;
  sourceVideoUrl: string;
  trimStartSec: number;
  trimEndSec: number;
  durationSec: number | null;
  language: string;
  productName: string;
  sellingPoints: string[];
  requirements: string;
  productImages: StudioCloneProductImage[];
  result: StudioCloneResult | null;
  errorCode: string;
  errorMessage: string;
  generationStatus: 'idle' | 'queued' | 'ready' | 'failed';
  generationTaskId: string | null;
  generationModel: string;
  generationRatio: string;
  generationDefinition: string;
  generationDurationSec: number | null;
  outputVideoUrl: string | null;
  generationErrorCode: string;
  generationErrorMessage: string;
};

function parseRemoteDetail(
  raw: Record<string, unknown>,
): MagicLightRemoteCloneDetail {
  const runStatus =
    raw.runStatus === 'ready' || raw.runStatus === 'failed'
      ? raw.runStatus
      : 'parsing';
  const generationStatus =
    raw.generationStatus === 'queued' ||
    raw.generationStatus === 'ready' ||
    raw.generationStatus === 'failed'
      ? raw.generationStatus
      : 'idle';
  return {
    taskId: String(raw.taskId ?? ''),
    runStatus,
    stage: typeof raw.stage === 'string' ? raw.stage : null,
    sourceVideoUrl: String(raw.sourceVideoUrl ?? ''),
    trimStartSec: Number(raw.trimStartSec ?? 0),
    trimEndSec: Number(raw.trimEndSec ?? 15),
    durationSec: raw.durationSec == null ? null : Number(raw.durationSec),
    language: String(raw.language ?? 'en'),
    productName: String(raw.productName ?? ''),
    sellingPoints: Array.isArray(raw.sellingPoints)
      ? raw.sellingPoints.map(String)
      : [],
    requirements: String(raw.requirements ?? ''),
    productImages: Array.isArray(raw.productImages)
      ? (raw.productImages as StudioCloneProductImage[])
      : [],
    result:
      raw.result && typeof raw.result === 'object'
        ? (raw.result as StudioCloneResult)
        : null,
    errorCode: String(raw.errorCode ?? ''),
    errorMessage: String(raw.errorMessage ?? ''),
    generationStatus,
    generationTaskId: raw.generationTaskId
      ? String(raw.generationTaskId)
      : null,
    generationModel: String(raw.generationModel ?? ''),
    generationRatio: String(raw.generationRatio ?? ''),
    generationDefinition: String(raw.generationDefinition ?? '720'),
    generationDurationSec:
      raw.generationDurationSec == null
        ? null
        : Number(raw.generationDurationSec),
    outputVideoUrl:
      typeof raw.outputVideoUrl === 'string' && raw.outputVideoUrl.trim()
        ? raw.outputVideoUrl.trim()
        : null,
    generationErrorCode: String(raw.generationErrorCode ?? ''),
    generationErrorMessage: String(raw.generationErrorMessage ?? ''),
  };
}

export async function createMagicLightClone(
  baseUrl: string,
  accessToken: string,
  input: Omit<StudioCloneCreateInput, 'product'>,
): Promise<MagicLightRemoteCloneDetail> {
  const data = await requestMagicLight<Record<string, unknown>>(
    baseUrl,
    '/api/video-clone/create',
    {
      method: 'POST',
      accessToken,
      body: {
        sourceVideoUrl: input.sourceVideoUrl,
        trimStartSec: input.trimStartSec,
        trimEndSec: input.trimEndSec,
        ...(input.durationSec !== undefined
          ? { durationSec: input.durationSec }
          : {}),
        ...(input.width !== undefined ? { width: input.width } : {}),
        ...(input.height !== undefined ? { height: input.height } : {}),
        language: input.language,
        productName: input.productName,
        sellingPoints: input.sellingPoints,
        requirements: input.requirements,
        productImages: input.productImages,
      },
    },
  );
  return parseRemoteDetail(data);
}

export async function getMagicLightCloneTask(
  baseUrl: string,
  accessToken: string,
  taskId: string,
): Promise<MagicLightRemoteCloneDetail> {
  const data = await requestMagicLight<Record<string, unknown>>(
    baseUrl,
    `/api/video-clone/task/${encodeURIComponent(taskId)}`,
    {
      method: 'GET',
      accessToken,
    },
  );
  return parseRemoteDetail(data);
}

export async function updateMagicLightCloneScript(
  baseUrl: string,
  accessToken: string,
  taskId: string,
  input: StudioCloneUpdateScriptInput,
): Promise<MagicLightRemoteCloneDetail> {
  const data = await requestMagicLight<Record<string, unknown>>(
    baseUrl,
    `/api/video-clone/task/${encodeURIComponent(taskId)}`,
    {
      method: 'POST',
      accessToken,
      body: input,
    },
  );
  return parseRemoteDetail(data);
}

export async function generateMagicLightClone(
  baseUrl: string,
  accessToken: string,
  taskId: string,
  input: StudioCloneGenerateInput,
): Promise<MagicLightRemoteCloneDetail> {
  const data = await requestMagicLight<Record<string, unknown>>(
    baseUrl,
    `/api/video-clone/task/${encodeURIComponent(taskId)}/generate`,
    {
      method: 'POST',
      accessToken,
      body: input,
    },
  );
  return parseRemoteDetail(data);
}

export function runCloneQualityChecks(input: {
  outputVideoUrl: string | null;
  durationSec: number | null;
  analysisResult: StudioCloneResult | null;
  archivedSegments?: { visualCue: string }[];
}): StudioQcReport {
  const checks: StudioQcReport['checks'] = [];
  const hasValidVideo = Boolean(
    input.outputVideoUrl && /^https:\/\//i.test(input.outputVideoUrl),
  );
  checks.push({
    key: 'media_url',
    label: '成片文件可访问',
    passed: hasValidVideo,
    detail: hasValidVideo
      ? '已获得有效的 HTTPS 成片地址'
      : '缺少有效的成片 URL',
  });

  const duration =
    input.durationSec ?? input.analysisResult?.overview.durationSec ?? 0;
  const durationOk = duration >= 4 && duration <= 60;
  checks.push({
    key: 'duration',
    label: '成片时长规范（4–60s）',
    passed: durationOk,
    detail: durationOk
      ? `成片时长 ${duration} 秒，符合短视频规格`
      : `时长 ${duration} 秒超出 4–60 秒预期范围`,
  });

  const shots =
    input.archivedSegments?.map(({ visualCue }) => ({ prompt: visualCue })) ??
    input.analysisResult?.shots ??
    [];
  const shotsOk =
    shots.length > 0 && shots.every((s) => Boolean(s.prompt.trim()));
  checks.push({
    key: 'shots',
    label: '分镜与提示词完整',
    passed: shotsOk,
    detail: shotsOk
      ? `共 ${shots.length} 个分镜，均含有效提示词`
      : '分镜或提示词存在缺失',
  });

  const missingPlaceholders = (input.analysisResult?.assets ?? []).filter(
    (asset) => asset.type === 'product' && asset.status === 'placeholder',
  );
  const assetsOk = missingPlaceholders.length === 0;
  checks.push({
    key: 'product_assets',
    label: '核心商品资产已绑定',
    passed: !input.archivedSegments && assetsOk,
    detail: input.archivedSegments
      ? '历史版本未保存商品资产快照，请人工核对'
      : assetsOk
        ? '商品资产均已就位'
        : `仍有 ${missingPlaceholders.length} 个商品资产位为占位图，建议核验画面主体`,
  });

  const passed = checks
    .filter((c) => c.key !== 'product_assets')
    .every((c) => c.passed);
  return {
    passed,
    checkedAt: new Date().toISOString(),
    checks,
  };
}
