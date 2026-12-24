-- A scrapped or shifted machine keeps its row (active = false) so its production
-- history stays with the unit it ran in. A machine number is unique among working
-- machines, and each unit holds at most one row for it.
DROP INDEX IF EXISTS catalog.machines_number_unique;

CREATE UNIQUE INDEX machines_number_unique
  ON catalog.machines (organization_id, lower(machine_number))
  WHERE active;

CREATE UNIQUE INDEX machines_floor_number_unique
  ON catalog.machines (organization_id, production_floor_id, lower(machine_number));

-- The dashboard projection reads payloads only, so take retired machines and their
-- stopped maintenance schedules out of it.
CREATE FUNCTION derived.drop_inactive_dashboard_source_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  DELETE FROM derived.dashboard_source_records
  WHERE organization_id = NEW.organization_id
    AND source_schema = TG_TABLE_SCHEMA
    AND source_table = TG_TABLE_NAME
    AND source_id = NEW.source_id;
  RETURN NULL;
END;
$$;

-- Triggers fire by name: "z_" runs these after sync_dashboard_source_*.
CREATE TRIGGER z_drop_inactive_machine
  AFTER INSERT OR UPDATE ON catalog.machines
  FOR EACH ROW WHEN (NOT NEW.active)
  EXECUTE FUNCTION derived.drop_inactive_dashboard_source_record();

-- Generated breakdown schedules are always inactive and stay as they are.
CREATE TRIGGER z_drop_inactive_maintenance_schedule
  AFTER INSERT OR UPDATE ON maintenance.machine_schedules
  FOR EACH ROW WHEN (NOT NEW.active AND NEW.source_payload->>'generated' IS DISTINCT FROM 'true')
  EXECUTE FUNCTION derived.drop_inactive_dashboard_source_record();
