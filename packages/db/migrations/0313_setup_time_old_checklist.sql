-- Two Setting Done entries counted the setup time from an old checklist, opened before the
-- setup went back to planning. Count from the material coming back to the machine instead
-- (approved by the user 2026-12-29). The old figure stays in the entry.
DO $$
DECLARE
  correction record;
  changed integer;
BEGIN
  FOR correction IN
    SELECT * FROM (VALUES
      ('P2260', 'HX-01', 1, 51006, 21),
      ('P3298', 'AC-02', 1, 37026, 381)
    ) AS entry(job_card, machine, setup_number, wrong_minutes, right_minutes)
  LOOP
    UPDATE manufacturing.shop_floor_stage_events event
    SET source_payload = event.source_payload || jsonb_build_object(
      'settingMinutes', correction.right_minutes,
      'settingMinutesBeforeCorrection', correction.wrong_minutes)
    FROM manufacturing.shop_floor_setup_state state, manufacturing.work_orders work_order,
      manufacturing.operation_setups setup, catalog.machines machine
    WHERE state.id = event.setup_state_id
      AND work_order.id = state.work_order_id AND work_order.job_card_number = correction.job_card
      AND setup.id = state.operation_setup_id AND setup.setup_number = correction.setup_number
      AND machine.id = COALESCE(event.machine_id, state.machine_id)
      AND machine.machine_number = correction.machine
      AND event.to_stage = 'setting' AND event.reversed_at IS NULL
      AND event.source_payload->>'settingMinutes' = correction.wrong_minutes::text;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed > 1 THEN
      RAISE EXCEPTION 'Expected one Setting Done entry for % on %, found %',
        correction.job_card, correction.machine, changed;
    END IF;
  END LOOP;
END $$;
