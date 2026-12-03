CREATE FUNCTION notify_outreach_message_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.status, OLD.send_at, OLD.error, OLD.followups_stopped_at)
      IS NOT DISTINCT FROM (NEW.status, NEW.send_at, NEW.error, NEW.followups_stopped_at) THEN
      RETURN NULL;
    END IF;
  END IF;
  PERFORM pg_notify('outreach_message_change', NEW.product);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER outreach_message_change
AFTER INSERT OR UPDATE ON outreach_messages
FOR EACH ROW EXECUTE FUNCTION notify_outreach_message_change();
