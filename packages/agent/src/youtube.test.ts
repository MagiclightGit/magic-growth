import { describe, expect, it } from 'vitest';
import {
  collectYouTubeCreatorsUntilTarget,
  extractContactSubpageUrls,
  extractExternalBioUrls,
  pickBestPublicContact,
  publicContactsFromDescription,
  publicContactsFromHtml,
  type YouTubeSearchHit,
} from './youtube.js';

describe('YouTube public contact extraction', () => {
  it('captures two-line business inquiry emails and ranks business emails first', () => {
    const description = [
      'Follow my tattoo journey!',
      'Fan art: fanmail@inkstudio.co',
      '',
      'Business inquiries:',
      'collab@inkstudio.co',
    ].join('\n');

    const contacts = publicContactsFromDescription(
      description,
      'https://www.youtube.com/channel/UC1234567890123456789012/about',
    );
    expect(contacts.map((c) => c.email)).toEqual([
      'collab@inkstudio.co',
      'fanmail@inkstudio.co',
    ]);
    expect(pickBestPublicContact(contacts)?.email).toBe('collab@inkstudio.co');
  });

  it('captures bare emails without business keywords while ignoring junk/platform addresses', () => {
    const description = [
      'asset logo@2x.png',
      'noreply@notifications.com',
      'help@linktr.ee',
      'maya.ink.art@gmail.com',
    ].join('\n');

    const contacts = publicContactsFromDescription(
      description,
      'https://www.youtube.com/watch?v=abcdefghijk',
    );
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.email).toBe('maya.ink.art@gmail.com');
  });

  it('extracts mailto links and visible emails from external bio HTML', () => {
    const html = `
      <html>
        <body>
          <a href="mailto:booking@tattoostudio.io?subject=Collab">Email Me</a>
          <p>Platform: privacy@example.com</p>
          <p>Management: mgmt@talentgroup.com</p>
        </body>
      </html>
    `;
    const contacts = publicContactsFromHtml(html, 'https://linktr.ee/maya');
    expect(contacts.map((c) => c.email)).toEqual([
      'booking@tattoostudio.io',
      'mgmt@talentgroup.com',
    ]);
    expect(contacts[0]?.source).toBe('https://linktr.ee/maya');
  });

  it('prioritizes link-in-bio hubs and personal websites while skipping social/storefront URLs', () => {
    const urls = extractExternalBioUrls([
      'IG: https://instagram.com/maya',
      'TikTok: https://www.tiktok.com/@maya',
      'Gear: https://amzn.to/abc123',
      'Links: https://linktr.ee/mayaink',
      'Site: https://mayatattoo.com/contact',
      'Video: https://youtu.be/abcdefghijk',
    ]);
    expect(urls).toEqual([
      'https://linktr.ee/mayaink',
      'https://mayatattoo.com/contact',
    ]);
  });

  it('normalizes bracketed [at] and [dot] obfuscated emails', () => {
    const contacts = publicContactsFromDescription(
      'Business inquiries: maya [at] inkstudio [dot] com or booking(at)tattoo.io',
      'https://www.youtube.com/channel/UC1234567890123456789012/about',
    );
    expect(contacts.map((c) => c.email)).toEqual([
      'maya@inkstudio.com',
      'booking@tattoo.io',
    ]);
  });

  it('extracts same-origin contact and about subpage URLs from personal site HTML', () => {
    const html = `
      <html>
        <body>
          <nav>
            <a href="/gallery">Gallery</a>
            <a href="/about-us">About</a>
            <a href="/contact">Contact Me</a>
            <a href="https://otherdomain.com/contact">External Contact</a>
            <a href="mailto:ignored@example.com">Mail</a>
          </nav>
        </body>
      </html>
    `;
    const subpages = extractContactSubpageUrls(
      html,
      'https://mayatattoo.com/',
      2,
    );
    expect(subpages).toEqual([
      'https://mayatattoo.com/contact',
      'https://mayatattoo.com/about-us',
    ]);
  });

  it('skips existing channels, stops immediately on target, and falls back from relevance to date', async () => {
    const mkHit = (
      id: string,
      email?: string,
      subs = '5000',
    ): YouTubeSearchHit => ({
      name: `Creator ${id}`,
      source: {
        channelId: id,
        videoId: `vid_${id.slice(-7)}`,
        videoTitle: `Video ${id}`,
        keyword: 'tattoo',
        collectedAt: '2026-12-03T00:00:00.000Z',
        subscribers: subs,
      },
      publicContacts: email
        ? [
            {
              email,
              source: `https://www.youtube.com/channel/${id}/about`,
              excerpt: email,
            },
          ]
        : [],
    });

    const calls: string[] = [];
    const result = await collectYouTubeCreatorsUntilTarget({
      targetCount: 2,
      minSubscribers: 1000,
      requireEmail: true,
      existingChannelIds: new Set(['UC0000000000000000000001']),
      maxPages: 10,
      fetchPage: async ({ order, pageToken, skipChannelIds }) => {
        calls.push(`${order}:${pageToken ?? 'p1'}`);
        if (order === 'relevance' && !pageToken) {
          // Page 1: one already-in-DB channel (skipped), one without email, one valid with email
          const raw = [
            mkHit('UC0000000000000000000001', 'old@studio.com'),
            mkHit('UC0000000000000000000002'),
            mkHit('UC0000000000000000000003', 'first@studio.com'),
          ];
          return {
            items: raw.filter((h) => !skipChannelIds.has(h.source.channelId)),
            rawChannelCount: raw.length,
            nextPageToken: undefined, // relevance exhausted -> should switch to 'date'
          };
        }
        if (order === 'date' && !pageToken) {
          const raw = [
            mkHit('UC0000000000000000000004', 'second@studio.com'),
            mkHit('UC0000000000000000000005', 'third@studio.com'),
          ];
          return {
            items: raw.filter((h) => !skipChannelIds.has(h.source.channelId)),
            rawChannelCount: raw.length,
            nextPageToken: 'p2',
          };
        }
        throw new Error('Should have stopped once targetCount=2 was reached');
      },
      deepLookupContacts: async () => [],
    });

    expect(calls).toEqual(['relevance:p1', 'date:p1']);
    expect(result.pagesSearched).toBe(2);
    expect(result.creators.map((c) => c.contact?.email)).toEqual([
      'first@studio.com',
      'second@studio.com',
    ]);
  });
});
