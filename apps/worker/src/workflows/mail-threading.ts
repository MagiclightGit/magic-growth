export type MailThreading = string | { inReplyTo: string; references?: string };

export function resolveThreading(
  threading?: MailThreading,
): { inReplyTo: string; references: string } | null {
  if (!threading) return null;
  if (typeof threading === 'string') {
    const id = normalizeRfcMessageId(threading);
    return id ? { inReplyTo: id, references: id } : null;
  }
  const inReplyTo = normalizeRfcMessageId(threading.inReplyTo);
  if (!inReplyTo) return null;
  const references = threading.references?.trim() || inReplyTo;
  return { inReplyTo, references };
}

export function normalizeRfcMessageId(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^<[^<>\s]+@[^<>\s]+>$/.test(trimmed)) return trimmed;
  if (/^[^<>\s]+@[^<>\s]+$/.test(trimmed)) return `<${trimmed}>`;
  const embedded = trimmed.match(/<[^<>\s]+@[^<>\s]+>/)?.[0];
  return embedded ?? null;
}

export function replyAddress(from: string) {
  return (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();
}
