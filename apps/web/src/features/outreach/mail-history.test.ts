import { expect, it } from 'vitest';
import { splitMailText, missingReplyText } from './mail-history';

it('detects a missing reply even when a greeting and quote remain', () => {
  const message =
    'Hi Gigi,\n\nPlease review the video outline.\n\nOn Sunday Gigi wrote:\n> Hi Henry';
  expect(missingReplyText(message, 'Hi Gigi, On Sunday Gigi wrote:')).toBe(
    true,
  );
  expect(
    missingReplyText(message, 'Hi Gigi,Please review the video outline.'),
  ).toBe(false);
  expect(missingReplyText('', 'HTML only')).toBe(false);
});

it('collapses Gmail history including nested quotes', () => {
  const header = 'On Sun, Dec 20, 2026 at 2:43 PM <a@example.org> wrote:';
  expect(
    splitMailText(
      `Hi Gigi,\r\n\r\nHenry\r\n\r\n${header}\r\n\r\n> Hi\r\n>\r\n> > Earlier`,
    ),
  ).toEqual({
    body: 'Hi Gigi,\n\nHenry',
    history: `${header}\n\nHi\n\nEarlier`,
  });
});
it('keeps inline answers, comparisons and quote-only replies visible', () => {
  for (const body of [
    '> price?\n$300\n> deadline?\nFriday',
    'Budget\n> 500',
    '> one\n> two',
    'On Monday we met',
  ])
    expect(splitMailText(body)).toEqual({ body });
});
it('recognizes Chinese replies', () => {
  expect(splitMailText('收到\n张三写道：\n> 你好').body).toBe('收到');
});
