-- Two more Setting Done entries saved with an old checklist's time (approved by the user 2026-12-29).
-- P2350: the job was really moved to another machine; count from the material coming back.
-- P2145: the real time is not recorded, so it is left without a time. The old figure stays in the entry.
DO $$
DECLARE
  correction record;
  changed integer;
BEGIN
  FOR correction IN
    SELECT * FROM (VALUES
      ('P2350', 'CNC-25', 2, 2387, 183),
      ('P2145', 'CNC-28', 1, 2051, NULL::integer)
    ) AS entry(job_card, machine, setup_number, wrong_minutes, right_minutes)
  LOOP
    UPDATE manufacturing.shop_floor_stage_events event
    SET source_payload = (event.source_payload - 'settingMinutes')
      || jsonb_build_object('settingMinutesBeforeCorrection', correction.wrong_minutes)
      || CASE WHEN correction.right_minutes IS NULL THEN '{}'::jsonb
        ELSE jsonb_build_object('settingMinutes', correction.right_minutes) END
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
