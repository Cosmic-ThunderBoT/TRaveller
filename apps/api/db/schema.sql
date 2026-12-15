-- STMS passenger-side schema (PostgreSQL 13+)
-- Sections A and B are owned by the passenger side (Hameem).
-- Section C holds minimal stand-in fleet tables so this schema runs on its own.
-- Replace or merge section C with Niloy's fleet schema once the table contract is agreed.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================ A. Identity ============================
CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  email           text NOT NULL,
  phone           text NOT NULL,
  password_hash   text NOT NULL,
  role            text NOT NULL DEFAULT 'passenger' CHECK (role IN ('passenger','driver','admin')),
  email_verified  boolean NOT NULL DEFAULT false,
  phone_verified  boolean NOT NULL DEFAULT false,
  home_lat        double precision,
  home_lng        double precision,
  home_label      text,
  fcm_token       text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));
CREATE UNIQUE INDEX users_phone_uq ON users (phone);

CREATE TABLE otps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify_email','verify_phone','reset_password')),
  code_hash   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  consumed    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otps_lookup ON otps (user_id, purpose, created_at DESC);

CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE favorites (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind     text NOT NULL CHECK (kind IN ('route','stop')),
  ref_id   uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, ref_id)
);

-- ============================ C. Fleet stand-ins ============================
CREATE TABLE stops (
  id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name  text NOT NULL UNIQUE,
  lat   double precision NOT NULL,
  lng   double precision NOT NULL
);

CREATE TABLE routes (
  id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name  text NOT NULL UNIQUE
);

CREATE TABLE route_stops (
  route_id        uuid NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  stop_id         uuid NOT NULL REFERENCES stops(id),
  seq             int  NOT NULL,
  offset_minutes  int  NOT NULL,          -- minutes after trip departure from the first stop
  distance_km     numeric(7,1) NOT NULL,  -- cumulative distance from the first stop
  PRIMARY KEY (route_id, stop_id),
  UNIQUE (route_id, seq)
);

CREATE TABLE segment_rates (
  segment     text PRIMARY KEY CHECK (segment IN ('general','premium','elite')),
  label       text NOT NULL,
  rate_per_km numeric(6,2) NOT NULL
);

CREATE TABLE buses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bus_number  text NOT NULL UNIQUE,
  segment     text NOT NULL REFERENCES segment_rates(segment),
  seat_rows   int NOT NULL,
  seat_cols   text[] NOT NULL,            -- e.g. {A,B,C,D}; the aisle sits after aisle_after columns
  aisle_after int NOT NULL DEFAULT 2,
  capacity    int NOT NULL
);

CREATE TABLE drivers (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  phone     text
);

CREATE TABLE trips (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id     uuid NOT NULL REFERENCES routes(id),
  bus_id       uuid NOT NULL REFERENCES buses(id),
  driver_id    uuid REFERENCES drivers(id),
  departure_at timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','active','completed','cancelled')),
  UNIQUE (bus_id, departure_at)
);
CREATE INDEX trips_search ON trips (route_id, departure_at);

CREATE TABLE trip_seats (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id   uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  label     text NOT NULL,
  seat_row  int NOT NULL,
  seat_col  text NOT NULL,
  UNIQUE (trip_id, label)
);

CREATE TABLE trip_positions (
  trip_id      uuid PRIMARY KEY REFERENCES trips(id) ON DELETE CASCADE,
  lat          double precision NOT NULL,
  lng          double precision NOT NULL,
  speed_kmh    double precision,
  recorded_at  timestamptz NOT NULL DEFAULT now()
);

-- ============================ B. Booking, payment, resale ============================
CREATE TABLE bookings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id),
  trip_id          uuid NOT NULL REFERENCES trips(id),
  boarding_stop_id uuid NOT NULL REFERENCES stops(id),
  dropoff_stop_id  uuid NOT NULL REFERENCES stops(id),
  total_fare       numeric(10,2) NOT NULL,
  status           text NOT NULL CHECK (status IN ('pending_payment','confirmed','cancelled','expired','failed')),
  idempotency_key  text,
  hold_expires_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX bookings_idem ON bookings (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX bookings_user ON bookings (user_id, created_at DESC);

CREATE TABLE tickets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id      uuid NOT NULL REFERENCES bookings(id),
  trip_id         uuid NOT NULL REFERENCES trips(id),
  seat_id         uuid NOT NULL REFERENCES trip_seats(id),
  owner_id        uuid NOT NULL REFERENCES users(id),
  boarding_stop_id uuid NOT NULL REFERENCES stops(id),
  dropoff_stop_id  uuid NOT NULL REFERENCES stops(id),
  fare            numeric(10,2) NOT NULL,       -- original face value, also the resale price cap
  paid_amount     numeric(10,2) NOT NULL,       -- what the current owner paid, used for refunds
  status          text NOT NULL CHECK (status IN ('pending','valid','listed','cancelled','expired')),
  qr_token        text NOT NULL,
  hold_expires_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
-- Equation 1.3: confirmed bookings for a seat on a trip <= 1.
-- This index is the last line of defence behind the row locks used in the service layer.
CREATE UNIQUE INDEX tickets_one_live_per_seat ON tickets (seat_id) WHERE status IN ('pending','valid','listed');
CREATE INDEX tickets_owner ON tickets (owner_id, created_at DESC);
CREATE INDEX tickets_trip ON tickets (trip_id);

CREATE TABLE resale_listings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id        uuid NOT NULL REFERENCES tickets(id),
  seller_id        uuid NOT NULL REFERENCES users(id),
  price            numeric(10,2) NOT NULL CHECK (price >= 0),
  status           text NOT NULL CHECK (status IN ('listed','claimed','completed','cancelled','expired')),
  buyer_id         uuid REFERENCES users(id),
  claim_expires_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX resale_one_active_per_ticket ON resale_listings (ticket_id) WHERE status IN ('listed','claimed');

CREATE TABLE ticket_transfers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id  uuid NOT NULL REFERENCES tickets(id),
  listing_id uuid NOT NULL REFERENCES resale_listings(id),
  from_user  uuid NOT NULL REFERENCES users(id),
  to_user    uuid NOT NULL REFERENCES users(id),
  price      numeric(10,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id),
  kind         text NOT NULL CHECK (kind IN ('booking','resale','refund','payout')),
  booking_id   uuid REFERENCES bookings(id),
  listing_id   uuid REFERENCES resale_listings(id),
  ticket_id    uuid REFERENCES tickets(id),
  amount       numeric(10,2) NOT NULL,
  status       text NOT NULL CHECK (status IN ('initiated','succeeded','failed','expired')),
  provider     text NOT NULL DEFAULT 'sandbox',
  provider_ref text NOT NULL,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payments_provider_ref ON payments (provider, provider_ref);
CREATE INDEX payments_user ON payments (user_id, created_at DESC);

CREATE TABLE reviews (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id),
  trip_id            uuid NOT NULL REFERENCES trips(id),
  bus_overall        int NOT NULL CHECK (bus_overall BETWEEN 1 AND 5),
  bus_cleanliness    int NOT NULL CHECK (bus_cleanliness BETWEEN 1 AND 5),
  bus_comfort        int NOT NULL CHECK (bus_comfort BETWEEN 1 AND 5),
  bus_service        int NOT NULL CHECK (bus_service BETWEEN 1 AND 5),
  driver_behavior    int NOT NULL CHECK (driver_behavior BETWEEN 1 AND 5),
  driver_punctuality int NOT NULL CHECK (driver_punctuality BETWEEN 1 AND 5),
  driver_safety      int NOT NULL CHECK (driver_safety BETWEEN 1 AND 5),
  driver_overall     int NOT NULL CHECK (driver_overall BETWEEN 1 AND 5),
  comment            text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, trip_id)
);

CREATE TABLE complaints (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id),
  trip_id    uuid REFERENCES trips(id),
  kind       text NOT NULL CHECK (kind IN ('complaint','suggestion')),
  message    text NOT NULL,
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','resolved','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       text NOT NULL,
  title      text NOT NULL,
  body       text NOT NULL,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  read       boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications (user_id, created_at DESC);

-- one alert of each type per ticket (leave_home, bus_approaching, delay, trip_reminder)
CREATE TABLE ticket_alerts (
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  type      text NOT NULL,
  sent_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticket_id, type)
);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  actor_id   uuid,
  action     text NOT NULL,
  entity     text NOT NULL,
  entity_id  text,
  meta       jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip         text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity ON audit_log (entity, entity_id);
