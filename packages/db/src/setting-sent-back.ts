/** SQL: this Setting Done event was sent back by Quality for re-setting, so the later Setting Done is the real one.
 * Kept import-free: machinist-flags.ts is used in the browser bundle. */
export function settingSentBackSql(event: string) {
  return `EXISTS (SELECT 1 FROM manufacturing.shop_floor_stage_events sent_back
    WHERE sent_back.setup_state_id = ${event}.setup_state_id AND sent_back.to_stage = 'resetting'
      AND sent_back.reversed_at IS NULL AND sent_back.source_payload->>'settingEventId' = ${event}.id::text)`
}
