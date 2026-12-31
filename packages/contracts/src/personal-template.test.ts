import { expect, it } from 'vitest';
import { personalizeOutreach, personalTemplateInput } from './outreach.js';

const template = {
  subject: 'Hi {{name}}',
  body: '{{name}} & {{name}}',
  revision: 0,
};
it('personalizes each recipient without treating names as replacement patterns', () => {
  expect(personalizeOutreach(template, ' $&\nLee ')).toEqual({
    subject: 'Hi $& Lee',
    body: '$& Lee & $& Lee',
  });
  expect(personalizeOutreach(template, ' ').subject).toBe('Hi there');
});
it('rejects owner overrides, invalid revisions and malformed messages', () => {
  expect(personalTemplateInput.safeParse(template).success).toBe(true);
  for (const change of [
    { actorId: 'other' },
    { product: 'other' },
    { revision: -1 },
    { subject: 'hi\nCC:' },
    { body: ' ' },
  ])
    expect(
      personalTemplateInput.safeParse({ ...template, ...change }).success,
    ).toBe(false);
});
