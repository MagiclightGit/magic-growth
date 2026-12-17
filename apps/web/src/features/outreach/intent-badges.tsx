import type { OutreachReply } from '@guangmo/contracts';
import { Badge } from '@/components/ui/badge';

export function IntentBadges({
  intent,
  suppressed,
}: {
  intent: OutreachReply['intent'];
  suppressed?: boolean;
}) {
  if (!intent) return null;
  return (
    <>
      {intent.complaint && (
        <Badge variant="danger">投诉风险 · 请管理员核查</Badge>
      )}
      {intent.removal && <Badge variant="warning">移除请求待核实</Badge>}
      {intent.unsubscribe && !suppressed && (
        <Badge variant="warning">疑似要求停发 · 请核实退订</Badge>
      )}
    </>
  );
}
