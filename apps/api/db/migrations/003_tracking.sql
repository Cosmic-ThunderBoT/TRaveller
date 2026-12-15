-- Live GPS tracking. Safe to run again, so this runs on each start.

-- A stop is authorized by an admin when status is 'active'. Passengers only see active stops.
ALTER TABLE stops ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
DO $$ BEGIN
  ALTER TABLE stops ADD CONSTRAINT stops_status_chk CHECK (status IN ('active','inactive'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Optional road shape of a route: jsonb array of [lat, lng] points, in driving order.
-- When empty the app draws straight lines between the stops.
ALTER TABLE routes ADD COLUMN IF NOT EXISTS path jsonb;

ALTER TABLE trip_positions ADD COLUMN IF NOT EXISTS heading_deg double precision;
ALTER TABLE trip_positions ADD COLUMN IF NOT EXISTS accuracy_m double precision;
ALTER TABLE trip_positions ADD COLUMN IF NOT EXISTS along_km double precision;

-- History of accepted GPS fixes (used for the trail on the map and for the observed speed).
CREATE TABLE IF NOT EXISTS trip_position_log (
  id          bigserial PRIMARY KEY,
  trip_id     uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  speed_kmh   double precision,
  along_km    double precision,
  recorded_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS trip_position_log_trip_time ON trip_position_log (trip_id, recorded_at DESC);
