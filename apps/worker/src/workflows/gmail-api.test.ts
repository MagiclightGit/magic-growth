import { afterEach, expect, it, vi } from 'vitest';
import { GmailApiClient } from './gmail-api.js';

function mockGmail() {
  vi.stubEnv('GMAIL_OAUTH_CLIENT_ID', 'test-client');
  vi.stubEnv('GMAIL_OAUTH_CLIENT_SECRET', 'test-secret');
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ access_token: 'test-token' }));
  vi.stubGlobal('fetch', fetch);
  return {
    fetch,
    client: new GmailApiClient('sender@example.com', 'Sender', {
      refreshToken: 'test-refresh',
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const mail = {
  id: 'outreach-1',
  mailbox: 'sender@example.com',
  recipient: 'creator@example.com',
  subject: 'Hello',
  body: 'Hello',
};

it('stores the Message-ID from the Gmail-saved copy', async () => {
  const { client, fetch } = mockGmail();
  fetch.mockResolvedValueOnce(Response.json({ id: 'sent-1' }));
  fetch.mockResolvedValueOnce(
    Response.json({
      payload: {
        headers: [{ name: 'Message-Id', value: '<rewritten@mail.gmail.com>' }],
      },
    }),
  );
  await expect(client.send(mail)).resolves.toEqual({
    gmailId: 'sent-1',
    messageId: '<rewritten@mail.gmail.com>',
  });
});

it('keeps an accepted send successful when its metadata cannot be read', async () => {
  const { client, fetch } = mockGmail();
  fetch.mockResolvedValueOnce(Response.json({ id: 'sent-1' }));
  fetch.mockRejectedValueOnce(new Error('metadata unavailable'));
  await expect(client.send(mail)).resolves.toEqual({
    gmailId: 'sent-1',
    messageId: '<outreach-outreach-1@example.com>',
  });
});

it('finds the referenced sent copy when a reply comes from another address', async () => {
  const { client, fetch } = mockGmail();
  const sentCopy = (id: string, recipient: string, label: string) => ({
    id,
    labelIds: [label],
    internalDate: '1796300000000',
    payload: {
      headers: [
        { name: 'Message-ID', value: `<${id}@mail.gmail.com>` },
        { name: 'To', value: recipient },
        { name: 'Subject', value: 'Hello' },
      ],
    },
  });
  fetch.mockResolvedValueOnce(
    Response.json({
      messages: [
        sentCopy('matched', mail.recipient, 'SENT'),
        sentCopy('unreferenced', mail.recipient, 'SENT'),
        sentCopy('invalid-recipient', 'invalid-address', 'SENT'),
        sentCopy('incoming', mail.recipient, 'INBOX'),
      ],
    }),
  );
  await expect(
    client.sentReferences({
      threadId: 'thread-1',
      externalId: 'reply-1',
      sender: 'alternate@example.com',
      references: new Set([
        '<matched@mail.gmail.com>',
        '<invalid-recipient@mail.gmail.com>',
        '<incoming@mail.gmail.com>',
      ]),
      body: 'Hello back',
      receivedAt: new Date(1796300100000),
    }),
  ).resolves.toEqual([
    {
      gmailId: 'matched',
      messageId: '<matched@mail.gmail.com>',
      recipient: mail.recipient,
      subject: mail.subject,
      sentAt: new Date(1796300000000),
    },
  ]);
});
