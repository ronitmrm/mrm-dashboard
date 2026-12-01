-- Closed production sessions: saved downtime now leaves out the scheduled
-- break (lunch/tea) minutes it overlaps. Runtime and targets are unchanged;
-- breakMinutes - additionalBreakMinutes is the overlap saved at close.
CREATE TEMP TABLE session_downtime_fix ON COMMIT DROP AS
SELECT session.id AS session_id,
  session.production_entry_id,
  GREATEST(
    (session.source_payload->>'downtimeMinutes')::numeric
      - ((session.source_payload->>'breakMinutes')::numeric
        - (session.source_payload->>'additionalBreakMinutes')::numeric),
    0
  )::integer AS downtime_minutes
FROM manufacturing.production_sessions session
WHERE session.status = 'closed'
  AND session.source_payload ?& ARRAY['downtimeMinutes', 'breakMinutes', 'additionalBreakMinutes']
  AND (session.source_payload->>'breakMinutes')::numeric
    > (session.source_payload->>'additionalBreakMinutes')::numeric
  AND (session.source_payload->>'downtimeMinutes')::numeric > 0;

UPDATE manufacturing.production_sessions session
SET source_payload = session.source_payload
  || jsonb_build_object('downtimeMinutes', fix.downtime_minutes)
FROM session_downtime_fix fix
WHERE session.id = fix.session_id;

UPDATE manufacturing.production_entries entry
SET source_payload = entry.source_payload
  || jsonb_build_object('downtimeMinutes', fix.downtime_minutes)
FROM session_downtime_fix fix
WHERE entry.id = fix.production_entry_id;
