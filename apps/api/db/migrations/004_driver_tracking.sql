-- Driver app, GPS sharing control, OSRM road paths and intracity routes. Safe to run again, so this runs on each start.

-- ---------------------------------------------------------------- driver accounts
-- A driver signs in with a normal user account (role 'driver') linked to one drivers row.
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS drivers_user_uq ON drivers (user_id) WHERE user_id IS NOT NULL;

-- ---------------------------------------------------------------- trip tracking state
-- tracking_enabled is the authoritative GPS-sharing switch. Only the server decides it.
ALTER TABLE trips ADD COLUMN IF NOT EXISTS tracking_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS tracking_changed_at timestamptz;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS tracking_changed_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS tracking_note text;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS ended_at timestamptz;
-- What the driver phone last reported about itself: 'ok', 'gps_off' (location service off) or 'no_permission'.
ALTER TABLE trips ADD COLUMN IF NOT EXISTS device_state text;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS device_state_at timestamptz;
-- Last time the driver phone reached the server for this trip (any request).
ALTER TABLE trips ADD COLUMN IF NOT EXISTS device_seen_at timestamptz;
DO $$ BEGIN
  ALTER TABLE trips ADD CONSTRAINT trips_device_state_chk CHECK (device_state IS NULL OR device_state IN ('ok','gps_off','no_permission'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------- GPS history
-- client_id makes a re-sent buffered fix harmless. source tells live fixes from ones sent late from the phone buffer.
ALTER TABLE trip_position_log ADD COLUMN IF NOT EXISTS client_id text;
ALTER TABLE trip_position_log ADD COLUMN IF NOT EXISTS heading_deg double precision;
ALTER TABLE trip_position_log ADD COLUMN IF NOT EXISTS accuracy_m double precision;
ALTER TABLE trip_position_log ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'live';
ALTER TABLE trip_position_log ADD COLUMN IF NOT EXISTS received_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS trip_position_log_client_uq ON trip_position_log (trip_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS trip_position_log_received ON trip_position_log (received_at);

-- ---------------------------------------------------------------- routes
-- intercity (between cities) or intracity (inside a city, such as Dhaka local buses).
ALTER TABLE routes ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'intercity';
DO $$ BEGIN
  ALTER TABLE routes ADD CONSTRAINT routes_kind_chk CHECK (kind IN ('intercity','intracity'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- Road shape fetched from the OSRM routing service, used when the admin has not drawn a path.
ALTER TABLE routes ADD COLUMN IF NOT EXISTS road_path jsonb;
ALTER TABLE routes ADD COLUMN IF NOT EXISTS road_path_at timestamptz;
ALTER TABLE routes ADD COLUMN IF NOT EXISTS road_path_error text;
