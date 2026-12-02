import { createOpenAI } from '@ai-sdk/openai';
import { Output, ToolLoopAgent } from 'ai';
import { z } from 'zod';
import {
  studioSegmentSchema,
  type StudioAngle,
  type StudioEventSource,
  type StudioQcCheck,
  type StudioQcReport,
  type StudioSegment,
} from '@guangmo/contracts';

const generatedScriptOutput = z.object({
  title: z.string().trim().min(2).max(200),
  script: z.string().trim().min(20).max(8000),
  durationSec: z.number().int().min(10).max(180),
  segments: z.array(studioSegmentSchema).length(4),
});

export interface StudioScriptOptions {
  eventTitle: string;
  factSummary: string;
  sources: StudioEventSource[];
  angle: StudioAngle;
  templateHook: string;
  templateSequence: string;
  targetDurationSec: number;
  productContext?: string;
  editRequest?: string | null;
  editScene?: string | null;
  previousScript?: string | null;
  apiKey?: string;
  baseURL?: string;
  model?: string;
}

export async function generateStudioScript(options: StudioScriptOptions) {
  if (!options.apiKey || !options.model) {
    throw new Error('模型服务尚未配置，无法自动生成视频脚本');
  }
  const provider = createOpenAI({
    apiKey: options.apiKey,
    baseURL: options.baseURL,
  });
  const angleInstruction =
    options.angle === 'flash'
      ? '本条为【事实快报】角度：3 秒内交代核心已证实事件、关键时间与可核验数据，不展开未经证实的猜测。'
      : '本条为【原因 / 影响解释】角度：围绕公开可核验来源拆解背景、原因与行业影响；若公开资料尚未披露确切原因，必须明确说明“原因尚未证实”，严禁编造原因。';

  const agent = new ToolLoopAgent({
    model: provider(options.model),
    instructions: `你是光魔社媒视频中台的脚本策划助手。只依据给定的已核验事实与来源编写短视频脚本，不得捏造数据、来源或未知原因。${angleInstruction}
输出必须严格包含 4 个按顺序排列的片段（key 依次为 opening、fact、explainer、ending），每段字幕（caption）精炼易读、单段不超过 65 字以避免竖屏字幕遮挡。`,
    output: Output.object({ schema: generatedScriptOutput }),
    maxOutputTokens: 3000,
  });

  const result = await agent.generate({
    prompt: JSON.stringify({
      productContext: options.productContext ?? '',
      eventTitle: options.eventTitle,
      factSummary: options.factSummary,
      sources: options.sources.map((s) => ({
        url: s.url,
        publisher: s.publisher,
        excerpt: s.excerpt,
      })),
      angle: options.angle,
      template: {
        hook: options.templateHook,
        sequence: options.templateSequence,
        targetDurationSec: options.targetDurationSec,
      },
      ...(options.editRequest
        ? {
            editRequest: options.editRequest,
            editScene: options.editScene ?? 'all',
            previousScript: options.previousScript ?? '',
          }
        : {}),
    }),
    abortSignal: AbortSignal.timeout(120000),
  });
  return generatedScriptOutput.parse(result.output);
}

function textBigrams(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, '')
    .trim();
  const grams = new Set<string>();
  for (let i = 0; i < cleaned.length - 1; i += 1) {
    grams.add(cleaned.slice(i, i + 2));
  }
  return grams;
}

export function scriptSimilarity(a: string, b: string): number {
  const setA = textBigrams(a);
  const setB = textBigrams(b);
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const gram of setA) {
    if (setB.has(gram)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : Math.round((intersection / union) * 100) / 100;
}

export function runStudioQualityChecks(input: {
  verifiedFact: boolean;
  sources: StudioEventSource[];
  angle: StudioAngle;
  script: string;
  segments: StudioSegment[];
  durationSec: number | null;
  mediaUrl: string | null;
  siblingScript?: string | null;
}): StudioQcReport {
  const checks: StudioQcCheck[] = [];

  const hasValidSource = input.sources.some((s) => /^https?:\/\//i.test(s.url));
  checks.push({
    key: 'facts_and_sources',
    label: '事实核验与来源',
    passed: input.verifiedFact && hasValidSource,
    detail:
      input.verifiedFact && hasValidSource
        ? `已核验事实，附 ${input.sources.length} 条可核查来源`
        : '缺少已核验事实或有效 HTTP(S) 来源，不允许自动出片',
  });

  const requiredKeys = ['opening', 'fact', 'explainer', 'ending'] as const;
  const presentKeys = new Set(input.segments.map((s) => s.key));
  const allSegmentsPresent = requiredKeys.every((k) => presentKeys.has(k));
  checks.push({
    key: 'segment_structure',
    label: '四段结构完整性',
    passed: allSegmentsPresent && input.script.trim().length >= 20,
    detail: allSegmentsPresent
      ? '开头、事实、解释、结尾四段齐全'
      : '分镜结构不完整，缺少必要片段',
  });

  const overflowSegment = input.segments.find(
    (s) => s.caption.trim().length > 80,
  );
  checks.push({
    key: 'subtitle_safe_area',
    label: '字幕安全区与字数',
    passed: !overflowSegment,
    detail: overflowSegment
      ? `片段「${overflowSegment.label}」字幕超过 80 字，存在竖屏溢出遮挡风险`
      : '各分镜字幕长度在安全区范围内',
  });

  const validDuration =
    input.durationSec !== null &&
    input.durationSec >= 5 &&
    input.durationSec <= 300;
  const monotonicSegments = input.segments.every((s) => s.endSec >= s.startSec);
  checks.push({
    key: 'duration_and_ratio',
    label: '时长与时间轴校验',
    passed: validDuration && monotonicSegments,
    detail:
      validDuration && monotonicSegments
        ? `成片时长 ${input.durationSec} 秒，时间轴顺序正常`
        : '成片时长缺失、越界或分镜时间戳倒序',
  });

  checks.push({
    key: 'media_availability',
    label: '成片素材可用性',
    passed: Boolean(input.mediaUrl && /^https?:\/\//i.test(input.mediaUrl)),
    detail: input.mediaUrl
      ? '已关联可访问的成片地址'
      : '尚未产出真实成片（等待外部视频生成服务返回）',
  });

  if (input.siblingScript) {
    const similarity = scriptSimilarity(input.script, input.siblingScript);
    checks.push({
      key: 'ab_differentiation',
      label: 'A/B 双角度差异度',
      passed: similarity < 0.75,
      detail:
        similarity < 0.75
          ? `与同事件另一角度脚本相似度 ${Math.round(similarity * 100)}%，差异达标`
          : `与同事件另一角度脚本相似度高达 ${Math.round(similarity * 100)}%，需重新拉开表达差异`,
    });
  } else {
    checks.push({
      key: 'ab_differentiation',
      label: 'A/B 双角度差异度',
      passed: true,
      detail: '同事件暂无对照角度脚本',
    });
  }

  return {
    passed: checks.every((c) => c.passed),
    checkedAt: new Date().toISOString(),
    checks,
  };
}
