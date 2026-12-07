import type { OutreachReplyOriginal } from '@guangmo/contracts';

export function replyOriginal(
  subject: string | undefined,
  text: string | null | undefined,
  html: string | false | null | undefined,
): OutreachReplyOriginal {
  const body = (text ?? '').replaceAll('\0', '');
  const markup = (html || '').replaceAll('\0', '');
  const textLimit = 250_000;
  const htmlLimit = 500_000;
  return {
    subject: subject?.replaceAll('\0', '').slice(0, 1000) ?? null,
    text: body.slice(0, textLimit),
    html: markup && markup.length <= htmlLimit ? markup : null,
    truncated: body.length > textLimit || markup.length > htmlLimit,
  };
}
