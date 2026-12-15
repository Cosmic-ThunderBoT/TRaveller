-- Admin side. Every statement is safe to run again, so this runs on each start.

ALTER TABLE buses ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
DO $$ BEGIN
  ALTER TABLE buses ADD CONSTRAINT buses_status_chk CHECK (status IN ('active','maintenance','inactive'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE drivers ADD COLUMN IF NOT EXISTS nid_number text;
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS license_number text;
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS experience_years int NOT NULL DEFAULT 0;
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS level text NOT NULL DEFAULT 'general';
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
DO $$ BEGIN
  ALTER TABLE drivers ADD CONSTRAINT drivers_status_chk CHECK (status IN ('pending','active','rejected','suspended'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE drivers ADD CONSTRAINT drivers_level_chk CHECK (level IN ('general','premium','elite'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE complaints ADD COLUMN IF NOT EXISTS admin_note text;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Driver Performance Score weights (percent, must add up to 100) and level thresholds
INSERT INTO settings (key, value) VALUES ('dps', '{
  "weights": {"rating": 25, "onTime": 20, "safety": 20, "experience": 15, "feedback": 10, "completion": 10},
  "thresholds": {"elite": 90, "premium": 80, "general": 70},
  "minReviews": 5
}'::jsonb) ON CONFLICT (key) DO NOTHING;
