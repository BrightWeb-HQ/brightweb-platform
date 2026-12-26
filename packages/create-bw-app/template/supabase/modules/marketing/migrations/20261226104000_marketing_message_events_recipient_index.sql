-- Support ON DELETE SET NULL from marketing_campaign_recipients. Without this index,
-- every deleted recipient scans all message events. The foreign key action compares
-- recipient_id with "=", so it can use a partial index that leaves out NULL rows.
CREATE INDEX IF NOT EXISTS marketing_message_events_recipient_idx
  ON public.marketing_message_events (recipient_id)
  WHERE recipient_id IS NOT NULL;
