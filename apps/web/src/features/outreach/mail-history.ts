const attribution =
  /^(?:On\s.+\bwrote|在?.+(?:写道|寫道)|Le\s.+a écrit)\s*[:：]$/i;

export function splitMailText(text: string) {
  const lines = text.trimEnd().split(/\r?\n/);
  let start = lines.length;
  while (start && /^(?:\s*>|\s*$)/.test(lines[start - 1]!)) start--;
  if (!start || start === lines.length) return { body: text };
  const history = lines.slice(start);
  const header = lines[start - 1]!.trim();
  const attributed = attribution.test(header);
  if (!attributed && history.filter((line) => /^\s*>/.test(line)).length < 2)
    return { body: text };
  const body = lines
    .slice(0, attributed ? start - 1 : start)
    .join('\n')
    .trimEnd();
  if (!body.trim()) return { body: text };
  return {
    body,
    history: [
      ...(attributed ? [header] : []),
      ...history.map((line) => line.replace(/^\s*(?:>[ \t]?)+/, '')),
    ]
      .join('\n')
      .trim(),
  };
}

export function missingReplyText(text: string, rendered: string) {
  const normalize = (value: string) =>
    value.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  const opening = normalize(
    splitMailText(text).body.split(
      /\r?\n(?:On [^\n]+ wrote:|[^\n]+写道：|> )/i,
    )[0] ?? '',
  ).slice(0, 64);
  return Boolean(opening) && !normalize(rendered).includes(opening);
}

function fold(content: DocumentFragment | string) {
  const details = document.createElement('details');
  details.className = 'mt-2';
  const summary = document.createElement('summary');
  summary.className =
    'w-fit cursor-pointer rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-primary';
  summary.textContent = '查看历史邮件';
  details.ontoggle = () => {
    summary.textContent = details.open ? '收起历史邮件' : '查看历史邮件';
  };
  const quote = document.createElement('div');
  quote.className = 'mt-2 border-s-2 ps-3 text-muted-foreground';
  quote.append(content);
  details.append(summary, quote);
  return details;
}

export function renderPlainMail(container: HTMLElement, text: string) {
  const { body, history } = splitMailText(text);
  container.classList.add('whitespace-pre-wrap');
  container.replaceChildren(body);
  if (history) container.append(fold(history));
}

export function foldHtmlHistory(container: HTMLElement) {
  const quote = container.querySelector('blockquote');
  if (!quote) return;
  const after = document.createRange();
  after.selectNodeContents(container);
  after.setStartAfter(quote);
  if (after.toString().trim()) return;
  let start: Node = quote;
  let previous: Node | null = null;
  while (start !== container) {
    previous = start.previousSibling;
    while (previous && !previous.textContent?.trim())
      previous = previous.previousSibling;
    if (previous || !start.parentNode) break;
    start = start.parentNode;
  }
  const header = previous?.textContent?.trim() ?? '';
  if (!previous || header.length > 500 || !attribution.test(header)) return;
  const range = document.createRange();
  range.selectNodeContents(container);
  range.setEndBefore(previous);
  if (!range.toString().trim()) return;
  range.selectNodeContents(container);
  range.setStartBefore(previous);
  container.append(fold(range.extractContents()));
}
