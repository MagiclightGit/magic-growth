import { expect, it } from 'vitest';
import { splitMailText } from './mail-history';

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
