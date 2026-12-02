import { load } from 'cheerio';
import { assertPublicHttpUrl, fetchHtml } from './source-times.js';

export type PageBodyUnavailableCode =
  'js_shell' | 'anti_bot' | 'empty_body' | 'fetch_failed';

export class PageBodyUnavailableError extends Error {
  readonly code: PageBodyUnavailableCode;
  readonly needsRender: boolean;

  constructor(
    code: PageBodyUnavailableCode,
    message: string,
    needsRender = false,
  ) {
    super(message);
    this.name = 'PageBodyUnavailableError';
    this.code = code;
    this.needsRender = needsRender;
  }
}

export type WatchPageResult =
  | {
      status: 'ok';
      text: string;
      method: 'static' | 'rendered';
      fetchedAt: string;
    }
  | {
      status: 'unavailable';
      code: PageBodyUnavailableCode;
      reason: string;
      fetchedAt: string;
    };

const jsPromptPattern =
  /you need to enable javascript|please enable javascript|enable javascript to run|javascript is required|requires javascript|turn on javascript|this app works best with javascript|浏览器未启用\s*javascript|请开启\s*javascript/i;

const antiBotPattern =
  /^(access denied|just a moment|verify you are human|attention required|checking your browser|enable cookies)/i;

const antiBotBodyPattern =
  /verify you are human|checking your browser before accessing|cf-browser-verification|captcha|access denied/i;

export function watchPageText(html: string) {
  const $ = load(html);
  const noscriptText = $('noscript').text().replace(/\s+/g, ' ').trim();
  const hasSpaShell =
    $('#root, #app, #__next, #__nuxt, [data-reactroot], script[type="module"]')
      .length > 0;
  $('script,style,noscript,svg,nav,footer,header,form').remove();
  const root = $('main').first().length ? $('main').first() : $('body');
  root.find('br').replaceWith('\n');
  root.find('p,div,section,article,li,h1,h2,h3,h4,tr').append('\n');
  const text = root
    .text()
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 30000);

  if (
    antiBotPattern.test(text) ||
    (text.length < 300 && antiBotBodyPattern.test(text))
  ) {
    throw new PageBodyUnavailableError(
      'anti_bot',
      '未取得正文：目标网页触发访问限制或人机校验，请使用匿名浏览器核对或手工补录',
      false,
    );
  }
  if (text.length < 240 && jsPromptPattern.test(text)) {
    throw new PageBodyUnavailableError(
      'js_shell',
      '未取得正文：网页仅返回 JavaScript 提示，未读取到业务正文',
      true,
    );
  }
  if (text.length < 40) {
    if (jsPromptPattern.test(noscriptText) || hasSpaShell) {
      throw new PageBodyUnavailableError(
        'js_shell',
        '未取得正文：网页为空壳 HTML 或依赖动态脚本渲染',
        true,
      );
    }
    throw new PageBodyUnavailableError(
      'empty_body',
      '未取得正文：网页正文不可用，可能需要登录或无有效内容，请手工补录',
      false,
    );
  }
  return text;
}

type PlaywrightModule = {
  chromium: {
    launch: (options: { headless: boolean; args?: string[] }) => Promise<{
      newContext: (options?: Record<string, unknown>) => Promise<{
        route: (
          url: string,
          handler: (route: {
            request: () => { url: () => string; resourceType: () => string };
            abort: (errorCode?: string) => Promise<void>;
            continue: () => Promise<void>;
          }) => Promise<void> | void,
        ) => Promise<void>;
        newPage: () => Promise<{
          goto: (
            url: string,
            options: { waitUntil: 'domcontentloaded'; timeout: number },
          ) => Promise<unknown>;
          waitForLoadState: (
            state: 'networkidle',
            options: { timeout: number },
          ) => Promise<void>;
          content: () => Promise<string>;
        }>;
        close: () => Promise<void>;
      }>;
      close: () => Promise<void>;
    }>;
  };
};

async function fetchRenderedHtml(
  url: string,
  signal: AbortSignal,
): Promise<string | null> {
  if (process.env.DISABLE_HEADLESS_RENDER === 'true') return null;
  await assertPublicHttpUrl(url, signal);
  let playwright: PlaywrightModule;
  try {
    const moduleName = 'playwright';
    playwright = (await import(moduleName)) as unknown as PlaywrightModule;
  } catch {
    return null;
  }
  const browser = await playwright.chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (compatible; GuangmoGrowth/1.0; +anonymous-public-reader)',
      javaScriptEnabled: true,
      ignoreHTTPSErrors: false,
    });
    try {
      await context.route('**/*', async (route) => {
        const req = route.request();
        const resourceType = req.resourceType();
        if (['image', 'media', 'font'].includes(resourceType)) {
          await route.abort();
          return;
        }
        try {
          await assertPublicHttpUrl(req.url(), signal);
          await route.continue();
        } catch {
          await route.abort('blockedbyclient');
        }
      });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await page
        .waitForLoadState('networkidle', { timeout: 4500 })
        .catch(() => {});
      return await page.content();
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

export async function collectWatchPageResult(
  url: string,
  options?: {
    fetchStaticHtml?: (url: string, signal: AbortSignal) => Promise<string>;
    renderDynamicHtml?: (
      url: string,
      signal: AbortSignal,
    ) => Promise<string | null>;
  },
): Promise<WatchPageResult> {
  const fetchedAt = new Date().toISOString();
  const signal = AbortSignal.timeout(25000);
  const fetchStatic = options?.fetchStaticHtml ?? fetchHtml;
  const renderDynamic = options?.renderDynamicHtml ?? fetchRenderedHtml;

  try {
    const html = await fetchStatic(url, signal);
    try {
      return {
        status: 'ok',
        text: watchPageText(html),
        method: 'static',
        fetchedAt,
      };
    } catch (error) {
      if (error instanceof PageBodyUnavailableError && error.needsRender) {
        try {
          const renderedHtml = await renderDynamic(url, signal);
          if (renderedHtml) {
            return {
              status: 'ok',
              text: watchPageText(renderedHtml),
              method: 'rendered',
              fetchedAt,
            };
          }
        } catch (renderError) {
          const reason =
            renderError instanceof PageBodyUnavailableError
              ? renderError.message
              : '未取得正文：动态页面渲染读取失败，请使用匿名浏览器核对或手工补录';
          return {
            status: 'unavailable',
            code:
              renderError instanceof PageBodyUnavailableError
                ? renderError.code
                : 'js_shell',
            reason,
            fetchedAt,
          };
        }
        return {
          status: 'unavailable',
          code: error.code,
          reason:
            '未取得正文：页面为动态渲染空壳且当前环境未启用受控渲染读取，请手工补录',
          fetchedAt,
        };
      }
      if (error instanceof PageBodyUnavailableError) {
        return {
          status: 'unavailable',
          code: error.code,
          reason: error.message,
          fetchedAt,
        };
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof PageBodyUnavailableError) {
      return {
        status: 'unavailable',
        code: error.code,
        reason: error.message,
        fetchedAt,
      };
    }
    const detail = error instanceof Error ? error.message : '读取失败';
    return {
      status: 'unavailable',
      code: 'fetch_failed',
      reason: `未取得正文：网页访问失败（${detail}），请检查公开可访问性或手工补录`,
      fetchedAt,
    };
  }
}

export async function collectWatchPage(url: string) {
  const result = await collectWatchPageResult(url);
  if (result.status === 'unavailable') {
    throw new PageBodyUnavailableError(result.code, result.reason, false);
  }
  return result.text;
}
