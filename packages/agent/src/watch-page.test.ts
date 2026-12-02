import { describe, it, expect, vi } from 'vitest';
import {
  collectWatchPageResult,
  PageBodyUnavailableError,
  watchPageText,
} from './watch-page.js';

describe('watchPageText & dynamic rendering fallback (F01)', () => {
  it('extracts readable evidence and removes navigation, scripts and styles', () => {
    const text = watchPageText(
      '<body><nav>navigation</nav><main><h1>Pricing</h1><p>Starter subscription costs 10 dollars a month.</p><p>Professional subscription costs 20 dollars.</p><script>malicious</script><style>hidden</style></main><footer>footer</footer></body>',
    );
    expect(text).toContain('Starter subscription');
    expect(text).toContain('\n');
    for (const ignored of ['navigation', 'malicious', 'hidden', 'footer'])
      expect(text).not.toContain(ignored);
  });

  it('rejects unavailable text, JS shells, noscript prompts, and anti-bot challenges', () => {
    expect(() => watchPageText('<body>Please login</body>')).toThrow();
    expect(() =>
      watchPageText(
        '<body>Just a moment please verify you are human before continuing to this page.</body>',
      ),
    ).toThrow(PageBodyUnavailableError);
    expect(() =>
      watchPageText(
        '<body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div></body>',
      ),
    ).toThrow(/空壳|JavaScript/);
    expect(() =>
      watchPageText(
        '<body><div>Welcome. You need to enable JavaScript to run this app cleanly in your browser.</div></body>',
      ),
    ).toThrow(/JavaScript/);
  });

  it('falls back to controlled dynamic rendering for SPA shells and returns rendered body', async () => {
    const renderDynamicHtml = vi.fn(
      async () =>
        '<body><main><h1>MagicTattoo</h1><p>AI Tattoo Generator for custom tattoo designs and stencil previews.</p></main></body>',
    );
    const result = await collectWatchPageResult('https://magictattoo.ai/', {
      fetchStaticHtml: async () =>
        '<html><body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div></body></html>',
      renderDynamicHtml,
    });
    expect(renderDynamicHtml).toHaveBeenCalledOnce();
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.method).toBe('rendered');
      expect(result.text).toContain('AI Tattoo Generator');
    }
  });

  it('marks dynamic shell as unavailable when rendering still cannot obtain body', async () => {
    const result = await collectWatchPageResult('https://magictattoo.ai/', {
      fetchStaticHtml: async () =>
        '<html><body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div></body></html>',
      renderDynamicHtml: async () => null,
    });
    expect(result.status).toBe('unavailable');
    if (result.status === 'unavailable') {
      expect(result.code).toBe('js_shell');
      expect(result.reason).toContain('未取得正文');
    }
  });
});
