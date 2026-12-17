// Only the author's own words count. Neither a generic rejection nor an opt-out footer is a request.
export function replyIntent(raw: string) {
  const own: string[] = [];
  for (const line of raw
    .slice(0, 250000)
    .replaceAll('\0', ' ')
    .split(/\r?\n/)) {
    const part = line.trim();
    if (
      /^(?:on .{1,600}wrote:|在.{1,600}写道[:：]|(?:[-_]+\s*)?(?:original message|forwarded message|原始邮件)|发件人[:：]|from:\s|--$)/iu.test(
        part,
      )
    )
      break;
    if (!part || part.startsWith('>')) continue;
    own.push(part);
  }
  const text = own.join(' ').replace(/\s+/g, ' ').replaceAll('’', "'");
  const removal =
    /\b(?:remove|delete|erase) (?:me|(?:my|this|our) (?:email(?: address)?|address|contact details|information|data)) (?:from|off) (?:all |any |all of )?(?:your |the |future )?(?:(?:mailing|email|contact|marketing|prospecting|distribution|outreach|subscriber|send) )?(?:lists?|databases?|records?|systems?|contacts?)\b|\b(?:delete|erase) (?:all )?(?:my|our) (?:personal )?(?:data|contact details)\b|请(?:将我从.{0,18}名单中移除|删除我的(?:邮箱|个人信息))/iu.test(
      text,
    );
  const complaint =
    /\b(?:file|lodge|submit) (?:a )?complaint\b|\b(?:report (?:you|this) (?:to|as)|take legal action|data protection authority)\b|投诉|法律行动/iu.test(
      text,
    );
  const stop =
    own.some((line) =>
      /^(?:please[ ,]+)?(?:unsubscribe(?: me| us)?|stop|remove me|退订|取消订阅)[.!。！]?$/iu.test(
        line,
      ),
    ) ||
    /(?:^|[.,!;:?]\s*|\b(?:please|kindly|could you|can you) )(?:(?:please|kindly)[, ]+)?(?:(?:stop|cease) (?:emailing|contacting|messaging) (?:me|us)|(?:stop|cease) sending (?:(?:me|us) )?(?:(?:any|more|further|these|your|such|unsolicited|commercial|promotional|marketing|sales|cold) ){0,6}(?:e-?mails?|messages?|communications?)|(?:do not|don't|never) (?:contact|email|message) (?:me|us)|(?:do not|don't) send (?:me|us) (?:any |more |further ){0,3}(?:emails?|messages?)|(?:never|do not|don't) contact (?:me|us) again|unsubscribe (?:me|us))\b/iu.test(
      text,
    ) ||
    /\b(?:we|i) (?:have )?never consented to receive (?:marketing|commercial) (?:emails?|messages?)\b|(?:请|麻烦)?(?:不要再|别再|停止)(?:给我(?:们)?发(?:送)?(?:邮件|信息)|联系我|发送(?:营销|商业)?邮件)|请退订/iu.test(
      text,
    );
  return { unsubscribe: removal || stop, removal, complaint };
}
