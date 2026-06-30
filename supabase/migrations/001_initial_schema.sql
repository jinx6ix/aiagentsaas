-- ============================================================
-- SafariSaaS — Master Schema Migration
-- 001_initial_schema.sql
-- ============================================================
-- Execution order:
--   1. Extensions
--   2. Enums
--   3. Core tenant/billing tables
--   4. Auth / users / roles
--   5. Permissions & tasks
--   6. Notifications
--   7. Bookings & itineraries
--   8. CRM
--   9. Invoicing & payments
--  10. Vehicles & guides
--  11. Hotels & costing
--  12. Flyers & media
--  13. Monitoring & audit
--  14. Error logging
--  15. RLS policies
--  16. Indexes
--  17. Triggers & functions
-- ============================================================

-- ─── 1. EXTENSIONS ───────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";  -- fuzzy search (fake data detection)
CREATE EXTENSION IF NOT EXISTS "unaccent"; -- name normalisation

-- ─── 2. ENUMS ────────────────────────────────────────────────
CREATE TYPE user_role AS ENUM ('director', 'admin', 'user');
CREATE TYPE user_status AS ENUM ('pending', 'active', 'suspended', 'deactivated');
CREATE TYPE plan_type AS ENUM ('per_seat', 'flat_rate', 'usage_based', 'freemium');
CREATE TYPE plan_tier AS ENUM ('starter', 'professional', 'agency');
CREATE TYPE billing_interval AS ENUM ('monthly', 'annual');
CREATE TYPE booking_status AS ENUM ('enquiry', 'quoted', 'confirmed', 'in_progress', 'completed', 'cancelled');
CREATE TYPE payment_status AS ENUM ('pending', 'partial', 'paid', 'refunded', 'failed');
CREATE TYPE payment_method AS ENUM ('mpesa', 'stripe', 'bank_transfer', 'paypal', 'cash');
CREATE TYPE task_status AS ENUM ('pending', 'accepted', 'in_progress', 'completed', 'overdue', 'cancelled');
CREATE TYPE notification_channel AS ENUM ('in_app', 'email', 'whatsapp');
CREATE TYPE notification_status AS ENUM ('queued', 'sent', 'delivered', 'failed', 'read');
CREATE TYPE record_permission_status AS ENUM ('pending', 'approved', 'denied', 'revoked', 'expired');
CREATE TYPE itinerary_source AS ENUM ('pdf', 'url', 'embed', 'manual', 'form');
CREATE TYPE room_type AS ENUM ('single', 'double', 'triple');
CREATE TYPE costing_tier AS ENUM ('budget', 'mid_range', 'luxury', 'custom');
CREATE TYPE vehicle_status AS ENUM ('available', 'assigned', 'maintenance', 'retired');
CREATE TYPE guide_status AS ENUM ('available', 'assigned', 'off_duty', 'inactive');
CREATE TYPE severity_level AS ENUM ('debug', 'info', 'warn', 'error', 'fatal');
CREATE TYPE flag_type AS ENUM ('speed_anomaly', 'duplicate_pattern', 'patterned_values', 'manual');
CREATE TYPE flag_status AS ENUM ('open', 'dismissed', 'escalated');
CREATE TYPE season_type AS ENUM ('peak', 'high', 'low', 'shoulder');
CREATE TYPE flyer_format AS ENUM ('a4_pdf', 'instagram', 'facebook', 'whatsapp_jpeg');
CREATE TYPE audit_action AS ENUM ('insert', 'update', 'delete', 'restore', 'login', 'logout', 'permission_grant', 'permission_deny', 'flag_raise', 'flag_dismiss');

-- ─── 3. TENANTS & BILLING ────────────────────────────────────

CREATE TABLE tenants (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name              TEXT NOT NULL,
  slug              TEXT UNIQUE NOT NULL,           -- used in subdomain routing
  company_code      TEXT UNIQUE NOT NULL,           -- join code for self-registration
  logo_url          TEXT,
  primary_color     TEXT DEFAULT '#10B981',
  email             TEXT NOT NULL,
  phone             TEXT,
  whatsapp_number   TEXT,                           -- company WhatsApp for alerts
  country           TEXT DEFAULT 'KE',
  timezone          TEXT DEFAULT 'Africa/Nairobi',
  plan_type         plan_type NOT NULL DEFAULT 'flat_rate',
  plan_tier         plan_tier NOT NULL DEFAULT 'starter',
  billing_interval  billing_interval DEFAULT 'monthly',
  seat_limit        INTEGER,                        -- NULL = unlimited
  seats_used        INTEGER NOT NULL DEFAULT 0,
  seats_pending     INTEGER NOT NULL DEFAULT 0,     -- invited but not accepted
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  mpesa_paybill     TEXT,
  trial_ends_at     TIMESTAMPTZ,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  is_suspended      BOOLEAN NOT NULL DEFAULT false,
  suspended_reason  TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE billing_events (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_type       TEXT NOT NULL,                   -- seat_added, seat_removed, plan_upgraded, payment_received
  amount_usd       NUMERIC(10,2),
  seats_delta      INTEGER DEFAULT 0,
  description      TEXT,
  stripe_event_id  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── 4. USERS & AUTH ─────────────────────────────────────────

CREATE TABLE users (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  auth_id             UUID UNIQUE,                  -- Supabase auth.users.id
  email               TEXT NOT NULL,
  full_name           TEXT NOT NULL,
  phone               TEXT,
  whatsapp_number     TEXT NOT NULL DEFAULT '',     -- required for task notifications
  avatar_url          TEXT,
  role                user_role NOT NULL DEFAULT 'user',
  status              user_status NOT NULL DEFAULT 'pending',
  invited_by          UUID REFERENCES users(id),
  verified_by         UUID REFERENCES users(id),
  verified_at         TIMESTAMPTZ,
  rejection_reason    TEXT,
  last_seen_at        TIMESTAMPTZ,                  -- updated by heartbeat
  last_ip             TEXT,
  last_device         TEXT,
  mfa_enabled         BOOLEAN NOT NULL DEFAULT false,
  session_fingerprint TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, email)
);

CREATE TABLE sessions (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ip_address        TEXT,
  device            TEXT,
  browser           TEXT,
  location          TEXT,
  fingerprint       TEXT,
  logged_in_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  logged_out_at     TIMESTAMPTZ,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE whatsapp_numbers (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  number       TEXT NOT NULL,
  verified     BOOLEAN NOT NULL DEFAULT false,
  verified_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id)
);

-- ─── 5. PERMISSIONS & TASKS ──────────────────────────────────

CREATE TABLE tasks (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  description     TEXT,
  assigned_to     UUID NOT NULL REFERENCES users(id),
  assigned_by     UUID NOT NULL REFERENCES users(id),
  client_id       UUID,                             -- FK set after CRM table
  booking_id      UUID,                             -- FK set after bookings table
  status          task_status NOT NULL DEFAULT 'pending',
  due_at          TIMESTAMPTZ,
  accepted_at     TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  handover_at     TIMESTAMPTZ,                      -- when client was formally handed over
  notes           TEXT,
  -- soft delete
  deleted_at      TIMESTAMPTZ,
  deleted_by      UUID REFERENCES users(id),
  -- stamp
  created_by      UUID NOT NULL REFERENCES users(id),
  updated_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE record_permissions (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  requester_id    UUID NOT NULL REFERENCES users(id),
  owner_id        UUID NOT NULL REFERENCES users(id),  -- the user who created the data
  table_name      TEXT NOT NULL,
  record_id       UUID NOT NULL,
  status          record_permission_status NOT NULL DEFAULT 'pending',
  requested_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  responded_at    TIMESTAMPTZ,
  granted_at      TIMESTAMPTZ,
  expires_at      TIMESTAMPTZ,
  revoked_at      TIMESTAMPTZ,
  denial_reason   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── 6. NOTIFICATIONS ────────────────────────────────────────

CREATE TABLE notifications (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  recipient_id    UUID NOT NULL REFERENCES users(id),
  sender_id       UUID REFERENCES users(id),
  title           TEXT NOT NULL,
  body            TEXT NOT NULL,
  type            TEXT NOT NULL,                    -- task_assigned, permission_request, error_alert, etc.
  data            JSONB DEFAULT '{}',               -- any extra context (task_id, booking_id, etc.)
  read_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE notification_log (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  notification_id UUID REFERENCES notifications(id),
  recipient_id    UUID REFERENCES users(id),
  channel         notification_channel NOT NULL,
  status          notification_status NOT NULL DEFAULT 'queued',
  provider        TEXT,                             -- resend, twilio, africas_talking
  provider_id     TEXT,                             -- provider's message ID
  attempt_count   INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  sent_at         TIMESTAMPTZ,
  delivered_at    TIMESTAMPTZ,
  failed_at       TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── 7. BOOKINGS & ITINERARIES ───────────────────────────────

CREATE TABLE itineraries (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  source            itinerary_source NOT NULL DEFAULT 'manual',
  source_url        TEXT,
  source_url_hash   TEXT,                           -- for embed dedup
  raw_content       TEXT,
  structured_json   JSONB NOT NULL DEFAULT '{}',    -- normalised by NVIDIA NIM
  days_count        INTEGER,
  destinations      TEXT[],
  highlights        TEXT[],
  inclusions        TEXT[],
  exclusions        TEXT[],
  status            TEXT NOT NULL DEFAULT 'draft',  -- draft, confirmed, archived
  synced_at         TIMESTAMPTZ,                    -- for embed sources
  -- soft delete
  deleted_at        TIMESTAMPTZ,
  deleted_by        UUID REFERENCES users(id),
  -- stamps
  created_by        UUID NOT NULL REFERENCES users(id),
  updated_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE itinerary_sync (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  itinerary_id    UUID REFERENCES itineraries(id),
  source_url      TEXT NOT NULL,
  url_hash        TEXT NOT NULL,
  last_content_hash TEXT,
  last_synced_at  TIMESTAMPTZ,
  sync_enabled    BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, source_url)
);

CREATE TABLE bookings (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reference       TEXT NOT NULL,                    -- human-readable: BKG-2024-001
  itinerary_id    UUID REFERENCES itineraries(id),
  client_id       UUID,                             -- FK set after clients table
  status          booking_status NOT NULL DEFAULT 'enquiry',
  travel_start    DATE,
  travel_end      DATE,
  pax_adults      INTEGER NOT NULL DEFAULT 1,
  pax_children    INTEGER NOT NULL DEFAULT 0,
  special_requests TEXT,
  internal_notes  TEXT,
  total_cost      NUMERIC(12,2),
  currency        TEXT NOT NULL DEFAULT 'KES',
  payment_status  payment_status NOT NULL DEFAULT 'pending',
  -- assignment
  assigned_to     UUID REFERENCES users(id),
  -- soft delete
  deleted_at      TIMESTAMPTZ,
  deleted_by      UUID REFERENCES users(id),
  -- stamps
  created_by      UUID NOT NULL REFERENCES users(id),
  updated_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, reference)
);

-- ─── 8. CRM ──────────────────────────────────────────────────

CREATE TABLE clients (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  full_name       TEXT NOT NULL,
  email           TEXT,
  phone           TEXT,
  whatsapp        TEXT,
  nationality     TEXT,
  passport_no     TEXT,
  date_of_birth   DATE,
  address         TEXT,
  notes           TEXT,
  lead_score      INTEGER DEFAULT 0,                -- 0-100, updated by AI agent
  source          TEXT,                             -- how they found the company
  assigned_to     UUID REFERENCES users(id),
  -- soft delete
  deleted_at      TIMESTAMPTZ,
  deleted_by      UUID REFERENCES users(id),
  -- stamps
  created_by      UUID NOT NULL REFERENCES users(id),
  updated_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add FK back-references now both tables exist
ALTER TABLE tasks ADD CONSTRAINT tasks_client_id_fk FOREIGN KEY (client_id) REFERENCES clients(id);
ALTER TABLE tasks ADD CONSTRAINT tasks_booking_id_fk FOREIGN KEY (booking_id) REFERENCES bookings(id);
ALTER TABLE bookings ADD CONSTRAINT bookings_client_id_fk FOREIGN KEY (client_id) REFERENCES clients(id);

CREATE TABLE client_interactions (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  client_id       UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  type            TEXT NOT NULL,                    -- call, email, whatsapp, meeting, note
  summary         TEXT NOT NULL,
  outcome         TEXT,
  next_action     TEXT,
  next_action_at  TIMESTAMPTZ,
  -- stamps
  created_by      UUID NOT NULL REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── 9. INVOICING & PAYMENTS ─────────────────────────────────

CREATE TABLE invoices (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reference       TEXT NOT NULL,
  booking_id      UUID REFERENCES bookings(id),
  client_id       UUID REFERENCES clients(id),
  subtotal        NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_rate        NUMERIC(5,2) NOT NULL DEFAULT 0,
  tax_amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount        NUMERIC(12,2) NOT NULL DEFAULT 0,
  total           NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency        TEXT NOT NULL DEFAULT 'KES',
  status          payment_status NOT NULL DEFAULT 'pending',
  due_date        DATE,
  notes           TEXT,
  pdf_url         TEXT,
  -- soft delete
  deleted_at      TIMESTAMPTZ,
  deleted_by      UUID REFERENCES users(id),
  -- stamps
  created_by      UUID NOT NULL REFERENCES users(id),
  updated_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id, reference)
);

CREATE TABLE invoice_items (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id      UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description     TEXT NOT NULL,
  quantity        NUMERIC(10,2) NOT NULL DEFAULT 1,
  unit_price      NUMERIC(12,2) NOT NULL,
  total           NUMERIC(12,2) NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE payments (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id      UUID REFERENCES invoices(id),
  booking_id      UUID REFERENCES bookings(id),
  amount          NUMERIC(12,2) NOT NULL,
  currency        TEXT NOT NULL DEFAULT 'KES',
  method          payment_method NOT NULL,
  status          payment_status NOT NULL DEFAULT 'pending',
  reference       TEXT,                             -- mpesa code / stripe PI
  mpesa_receipt   TEXT,
  stripe_payment_intent TEXT,
  paid_at         TIMESTAMPTZ,
  notes           TEXT,
  -- stamps
  created_by      UUID NOT NULL REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── 10. VEHICLES & GUIDES ───────────────────────────────────

CREATE TABLE vehicles (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  plate           TEXT,
  type            TEXT NOT NULL,                    -- landcruiser, minivan, coaster, etc.
  capacity        INTEGER NOT NULL,
  daily_rate      NUMERIC(10,2),
  currency        TEXT NOT NULL DEFAULT 'KES',
  status          vehicle_status NOT NULL DEFAULT 'available',
  notes           TEXT,
  -- soft delete
  deleted_at      TIMESTAMPTZ,
  deleted_by      UUID REFERENCES users(id),
  -- stamps
  created_by      UUID NOT NULL REFERENCES users(id),
  updated_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE guides (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  full_name       TEXT NOT NULL,
  phone           TEXT,
  email           TEXT,
  languages       TEXT[],
  specialisations TEXT[],
  daily_rate      NUMERIC(10,2),
  currency        TEXT NOT NULL DEFAULT 'KES',
  status          guide_status NOT NULL DEFAULT 'available',
  notes           TEXT,
  -- soft delete
  deleted_at      TIMESTAMPTZ,
  deleted_by      UUID REFERENCES users(id),
  -- stamps
  created_by      UUID NOT NULL REFERENCES users(id),
  updated_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE booking_assignments (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  booking_id      UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  vehicle_id      UUID REFERENCES vehicles(id),
  guide_id        UUID REFERENCES guides(id),
  start_date      DATE,
  end_date        DATE,
  notes           TEXT,
  created_by      UUID NOT NULL REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── 11. HOTELS & COSTING ────────────────────────────────────

CREATE TABLE hotels (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID REFERENCES tenants(id),      -- NULL = platform-wide hotel
  name            TEXT NOT NULL,
  destination     TEXT NOT NULL,
  county          TEXT,
  country         TEXT NOT NULL DEFAULT 'KE',
  category        INTEGER,                          -- star rating 1-5
  amenities       TEXT[],
  contact_phone   TEXT,
  contact_email   TEXT,
  notes           TEXT,
  -- soft delete
  deleted_at      TIMESTAMPTZ,
  deleted_by      UUID REFERENCES users(id),
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE hotel_rates (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  hotel_id        UUID NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  tenant_id       UUID REFERENCES tenants(id),      -- tenant-specific overrides
  season          season_type NOT NULL DEFAULT 'high',
  valid_from      DATE NOT NULL,
  valid_to        DATE NOT NULL,
  single_rate     NUMERIC(10,2) NOT NULL DEFAULT 0,
  double_rate     NUMERIC(10,2) NOT NULL DEFAULT 0,
  triple_rate     NUMERIC(10,2) NOT NULL DEFAULT 0,
  rate_includes   TEXT,                             -- e.g. "bed and breakfast"
  currency        TEXT NOT NULL DEFAULT 'USD',
  is_per_person   BOOLEAN NOT NULL DEFAULT false,   -- if false, rate is per room
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE costing_sheets (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  itinerary_id    UUID REFERENCES itineraries(id),
  booking_id      UUID REFERENCES bookings(id),
  title           TEXT NOT NULL,
  tier            costing_tier NOT NULL DEFAULT 'custom',
  pax_adults      INTEGER NOT NULL DEFAULT 1,
  pax_children    INTEGER NOT NULL DEFAULT 0,
  subtotal        NUMERIC(12,2) NOT NULL DEFAULT 0,
  markup_pct      NUMERIC(5,2) NOT NULL DEFAULT 0,
  markup_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
  total           NUMERIC(12,2) NOT NULL DEFAULT 0,
  per_person      NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency        TEXT NOT NULL DEFAULT 'USD',
  valid_from      DATE,
  valid_to        DATE,
  notes           TEXT,
  is_selected     BOOLEAN NOT NULL DEFAULT false,   -- promoted to quote/invoice
  -- soft delete
  deleted_at      TIMESTAMPTZ,
  deleted_by      UUID REFERENCES users(id),
  -- stamps
  created_by      UUID NOT NULL REFERENCES users(id),
  updated_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE costing_line_items (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  costing_sheet_id UUID NOT NULL REFERENCES costing_sheets(id) ON DELETE CASCADE,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category        TEXT NOT NULL,                    -- accommodation, transport, meals, park_fees, guide, activity, other
  description     TEXT NOT NULL,
  hotel_id        UUID REFERENCES hotels(id),
  hotel_rate_id   UUID REFERENCES hotel_rates(id),
  unit_cost       NUMERIC(12,2) NOT NULL DEFAULT 0,
  quantity        NUMERIC(10,2) NOT NULL DEFAULT 1,
  unit            TEXT,                             -- night, day, person, room
  total           NUMERIC(12,2) NOT NULL DEFAULT 0,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE room_allocations (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  costing_sheet_id UUID NOT NULL REFERENCES costing_sheets(id) ON DELETE CASCADE,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  hotel_id        UUID NOT NULL REFERENCES hotels(id),
  hotel_rate_id   UUID NOT NULL REFERENCES hotel_rates(id),
  night_date      DATE NOT NULL,
  room_type       room_type NOT NULL,
  quantity        INTEGER NOT NULL DEFAULT 1,
  rate_per_room   NUMERIC(10,2) NOT NULL,
  pax_in_room     INTEGER NOT NULL DEFAULT 1,
  total           NUMERIC(12,2) NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── 12. FLYERS & MEDIA ──────────────────────────────────────

CREATE TABLE media_items (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  destination     TEXT,
  title           TEXT,
  description     TEXT,
  storage_url     TEXT NOT NULL,
  thumbnail_url   TEXT,
  mime_type       TEXT,
  size_bytes      BIGINT,
  width           INTEGER,
  height          INTEGER,
  ai_caption      TEXT,
  tags            TEXT[],
  -- soft delete
  deleted_at      TIMESTAMPTZ,
  deleted_by      UUID REFERENCES users(id),
  created_by      UUID NOT NULL REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE flyer_renders (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  itinerary_id     UUID REFERENCES itineraries(id),
  costing_sheet_id UUID REFERENCES costing_sheets(id),
  format           flyer_format NOT NULL,
  template_name    TEXT NOT NULL DEFAULT 'default',
  storage_url      TEXT,
  status           TEXT NOT NULL DEFAULT 'queued',  -- queued, rendering, done, failed
  error            TEXT,
  rendered_at      TIMESTAMPTZ,
  created_by       UUID NOT NULL REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── 13. MONITORING & AUDIT ──────────────────────────────────

CREATE TABLE audit_logs (
  id              BIGSERIAL PRIMARY KEY,
  tenant_id       UUID REFERENCES tenants(id),
  user_id         UUID REFERENCES users(id),
  user_role       user_role,
  user_email      TEXT,
  action          audit_action NOT NULL,
  table_name      TEXT NOT NULL,
  record_id       UUID,
  old_data        JSONB,
  new_data        JSONB,
  diff            JSONB,                            -- computed diff of old vs new
  ip_address      TEXT,
  user_agent      TEXT,
  session_id      UUID REFERENCES sessions(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  -- intentionally NO updated_at, NO soft-delete — immutable
);

CREATE TABLE data_flags (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id),
  table_name      TEXT NOT NULL,
  record_id       UUID NOT NULL,
  flag_type       flag_type NOT NULL,
  details         JSONB NOT NULL DEFAULT '{}',      -- anomaly specifics
  status          flag_status NOT NULL DEFAULT 'open',
  reviewed_by     UUID REFERENCES users(id),
  reviewed_at     TIMESTAMPTZ,
  review_note     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE heartbeats (
  id              BIGSERIAL PRIMARY KEY,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  session_id      UUID REFERENCES sessions(id),
  pinged_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  route           TEXT
);

-- ─── 14. ERROR LOGGING ───────────────────────────────────────

CREATE TABLE error_logs (
  id              BIGSERIAL PRIMARY KEY,
  tenant_id       UUID REFERENCES tenants(id),
  user_id         UUID REFERENCES users(id),
  user_role       user_role,
  user_email      TEXT,
  tenant_name     TEXT,
  severity        severity_level NOT NULL DEFAULT 'error',
  message         TEXT NOT NULL,
  stack_trace     TEXT,
  route           TEXT,
  method          TEXT,
  request_body    JSONB,                            -- sanitised — no passwords/cards
  response_status INTEGER,
  duration_ms     INTEGER,
  ip_address      TEXT,
  user_agent      TEXT,
  browser         TEXT,
  sentry_id       TEXT,
  extra           JSONB DEFAULT '{}',
  status          TEXT NOT NULL DEFAULT 'open',     -- open, in_progress, resolved
  resolved_by     UUID REFERENCES users(id),
  resolved_at     TIMESTAMPTZ,
  alerted_via     TEXT[],                           -- ['whatsapp','email']
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── 15. ROW LEVEL SECURITY ──────────────────────────────────

ALTER TABLE tenants              ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_events       ENABLE ROW LEVEL SECURITY;
ALTER TABLE users                ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions             ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_numbers     ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks                ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_permissions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications        ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_log     ENABLE ROW LEVEL SECURITY;
ALTER TABLE itineraries          ENABLE ROW LEVEL SECURITY;
ALTER TABLE itinerary_sync       ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings             ENABLE ROW LEVEL SECURITY;
ALTER TABLE clients              ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_interactions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices             ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_items        ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments             ENABLE ROW LEVEL SECURITY;
ALTER TABLE vehicles             ENABLE ROW LEVEL SECURITY;
ALTER TABLE guides               ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_assignments  ENABLE ROW LEVEL SECURITY;
ALTER TABLE hotels               ENABLE ROW LEVEL SECURITY;
ALTER TABLE hotel_rates          ENABLE ROW LEVEL SECURITY;
ALTER TABLE costing_sheets       ENABLE ROW LEVEL SECURITY;
ALTER TABLE costing_line_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_allocations     ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_items          ENABLE ROW LEVEL SECURITY;
ALTER TABLE flyer_renders        ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs           ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_flags           ENABLE ROW LEVEL SECURITY;
ALTER TABLE heartbeats           ENABLE ROW LEVEL SECURITY;
ALTER TABLE error_logs           ENABLE ROW LEVEL SECURITY;

-- Helper function: get current user's tenant_id from JWT
CREATE OR REPLACE FUNCTION auth_tenant_id() RETURNS UUID AS $$
  SELECT (auth.jwt() ->> 'tenant_id')::UUID;
$$ LANGUAGE SQL STABLE SECURITY DEFINER;

-- Helper function: get current user's role from JWT
CREATE OR REPLACE FUNCTION auth_role() RETURNS TEXT AS $$
  SELECT auth.jwt() ->> 'user_role';
$$ LANGUAGE SQL STABLE SECURITY DEFINER;

-- Helper function: get current user's id from JWT
CREATE OR REPLACE FUNCTION auth_user_id() RETURNS UUID AS $$
  SELECT (auth.jwt() ->> 'user_id')::UUID;
$$ LANGUAGE SQL STABLE SECURITY DEFINER;

-- ── TENANT policies ──
CREATE POLICY "tenant_own" ON tenants
  FOR ALL USING (id = auth_tenant_id());

-- ── USER policies ──
-- Users see only their own company's users
CREATE POLICY "users_same_tenant" ON users
  FOR SELECT USING (tenant_id = auth_tenant_id());

-- Only director/admin can insert users
CREATE POLICY "users_insert_admin" ON users
  FOR INSERT WITH CHECK (
    tenant_id = auth_tenant_id()
    AND auth_role() IN ('director', 'admin')
  );

-- Users can update their own profile; admin/director can update any within tenant
CREATE POLICY "users_update" ON users
  FOR UPDATE USING (
    tenant_id = auth_tenant_id()
    AND (id = auth_user_id() OR auth_role() IN ('director', 'admin'))
  );

-- Only director can delete users (soft delete via updated_at)
CREATE POLICY "users_delete_director" ON users
  FOR DELETE USING (
    tenant_id = auth_tenant_id()
    AND auth_role() = 'director'
  );

-- ── GENERIC TENANT ISOLATION helper macro (applied per table) ──
-- SELECT: all roles see own tenant, non-deleted records
-- INSERT: all roles can insert into own tenant
-- UPDATE: only own records (created_by) OR director
-- DELETE: only own records (created_by) OR director

-- Bookings
CREATE POLICY "bookings_select" ON bookings FOR SELECT
  USING (tenant_id = auth_tenant_id() AND deleted_at IS NULL);
CREATE POLICY "bookings_insert" ON bookings FOR INSERT
  WITH CHECK (tenant_id = auth_tenant_id());
CREATE POLICY "bookings_update" ON bookings FOR UPDATE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() = 'director'));
CREATE POLICY "bookings_delete" ON bookings FOR DELETE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() = 'director'));

-- Clients
CREATE POLICY "clients_select" ON clients FOR SELECT
  USING (tenant_id = auth_tenant_id() AND deleted_at IS NULL);
CREATE POLICY "clients_insert" ON clients FOR INSERT
  WITH CHECK (tenant_id = auth_tenant_id());
CREATE POLICY "clients_update" ON clients FOR UPDATE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() = 'director'));
CREATE POLICY "clients_delete" ON clients FOR DELETE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() = 'director'));

-- Itineraries
CREATE POLICY "itineraries_select" ON itineraries FOR SELECT
  USING (tenant_id = auth_tenant_id() AND deleted_at IS NULL);
CREATE POLICY "itineraries_insert" ON itineraries FOR INSERT
  WITH CHECK (tenant_id = auth_tenant_id());
CREATE POLICY "itineraries_update" ON itineraries FOR UPDATE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() = 'director'));
CREATE POLICY "itineraries_delete" ON itineraries FOR DELETE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() = 'director'));

-- Tasks — assigned user can update status; creator or director can do anything
CREATE POLICY "tasks_select" ON tasks FOR SELECT
  USING (tenant_id = auth_tenant_id() AND deleted_at IS NULL);
CREATE POLICY "tasks_insert" ON tasks FOR INSERT
  WITH CHECK (tenant_id = auth_tenant_id()
    AND auth_role() IN ('director', 'admin'));
CREATE POLICY "tasks_update" ON tasks FOR UPDATE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id()
         OR assigned_to = auth_user_id()
         OR auth_role() = 'director'));
CREATE POLICY "tasks_delete" ON tasks FOR DELETE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() = 'director'));

-- Invoices
CREATE POLICY "invoices_select" ON invoices FOR SELECT
  USING (tenant_id = auth_tenant_id() AND deleted_at IS NULL);
CREATE POLICY "invoices_insert" ON invoices FOR INSERT
  WITH CHECK (tenant_id = auth_tenant_id());
CREATE POLICY "invoices_update" ON invoices FOR UPDATE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() IN ('director', 'admin')));
CREATE POLICY "invoices_delete" ON invoices FOR DELETE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() = 'director'));

-- Costing sheets
CREATE POLICY "costing_select" ON costing_sheets FOR SELECT
  USING (tenant_id = auth_tenant_id() AND deleted_at IS NULL);
CREATE POLICY "costing_insert" ON costing_sheets FOR INSERT
  WITH CHECK (tenant_id = auth_tenant_id());
CREATE POLICY "costing_update" ON costing_sheets FOR UPDATE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() IN ('director', 'admin')));
CREATE POLICY "costing_delete" ON costing_sheets FOR DELETE
  USING (tenant_id = auth_tenant_id()
    AND (created_by = auth_user_id() OR auth_role() = 'director'));

-- Vehicles & Guides — admin+ can manage
CREATE POLICY "vehicles_tenant" ON vehicles FOR ALL
  USING (tenant_id = auth_tenant_id() AND deleted_at IS NULL);
CREATE POLICY "guides_tenant" ON guides FOR ALL
  USING (tenant_id = auth_tenant_id() AND deleted_at IS NULL);

-- Notifications — users see only their own
CREATE POLICY "notifications_own" ON notifications FOR SELECT
  USING (recipient_id = auth_user_id() AND tenant_id = auth_tenant_id());
CREATE POLICY "notifications_insert" ON notifications FOR INSERT
  WITH CHECK (tenant_id = auth_tenant_id());
CREATE POLICY "notifications_update_own" ON notifications FOR UPDATE
  USING (recipient_id = auth_user_id());

-- Audit logs — director sees own tenant; no one can insert/update/delete via API
CREATE POLICY "audit_director_view" ON audit_logs FOR SELECT
  USING (tenant_id = auth_tenant_id() AND auth_role() IN ('director', 'admin'));

-- Heartbeats — users write own, director reads all in tenant
CREATE POLICY "heartbeats_own_insert" ON heartbeats FOR INSERT
  WITH CHECK (user_id = auth_user_id() AND tenant_id = auth_tenant_id());
CREATE POLICY "heartbeats_director_view" ON heartbeats FOR SELECT
  USING (tenant_id = auth_tenant_id() AND auth_role() IN ('director', 'admin'));

-- Data flags — director/admin view all; system inserts
CREATE POLICY "flags_director_view" ON data_flags FOR SELECT
  USING (tenant_id = auth_tenant_id() AND auth_role() IN ('director', 'admin'));
CREATE POLICY "flags_update_director" ON data_flags FOR UPDATE
  USING (tenant_id = auth_tenant_id() AND auth_role() IN ('director', 'admin'));

-- Hotels — shared platform hotels visible to all; tenant hotels visible to own tenant
CREATE POLICY "hotels_view" ON hotels FOR SELECT
  USING (tenant_id IS NULL OR tenant_id = auth_tenant_id());
CREATE POLICY "hotels_insert" ON hotels FOR INSERT
  WITH CHECK (tenant_id = auth_tenant_id() AND auth_role() IN ('director', 'admin'));

-- Hotel rates
CREATE POLICY "hotel_rates_view" ON hotel_rates FOR SELECT
  USING (tenant_id IS NULL OR tenant_id = auth_tenant_id());

-- Sessions
CREATE POLICY "sessions_own" ON sessions FOR SELECT
  USING (user_id = auth_user_id() OR
    (tenant_id = auth_tenant_id() AND auth_role() IN ('director', 'admin')));

-- Record permissions
CREATE POLICY "record_perm_parties" ON record_permissions FOR SELECT
  USING (tenant_id = auth_tenant_id()
    AND (requester_id = auth_user_id()
         OR owner_id = auth_user_id()
         OR auth_role() = 'director'));

-- ─── 16. INDEXES ─────────────────────────────────────────────

-- Tenant lookups
CREATE INDEX idx_tenants_slug ON tenants(slug);
CREATE INDEX idx_tenants_company_code ON tenants(company_code);

-- User lookups
CREATE INDEX idx_users_tenant ON users(tenant_id);
CREATE INDEX idx_users_auth_id ON users(auth_id);
CREATE INDEX idx_users_email ON users(tenant_id, email);
CREATE INDEX idx_users_status ON users(tenant_id, status);

-- Sessions
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_tenant_active ON sessions(tenant_id, is_active);

-- Bookings
CREATE INDEX idx_bookings_tenant ON bookings(tenant_id);
CREATE INDEX idx_bookings_client ON bookings(client_id);
CREATE INDEX idx_bookings_status ON bookings(tenant_id, status);
CREATE INDEX idx_bookings_created_by ON bookings(created_by);
CREATE INDEX idx_bookings_deleted ON bookings(tenant_id, deleted_at);
CREATE INDEX idx_bookings_travel ON bookings(tenant_id, travel_start, travel_end);

-- Clients
CREATE INDEX idx_clients_tenant ON clients(tenant_id);
CREATE INDEX idx_clients_created_by ON clients(created_by);
CREATE INDEX idx_clients_deleted ON clients(tenant_id, deleted_at);
CREATE INDEX idx_clients_name_trgm ON clients USING gin(full_name gin_trgm_ops);
CREATE INDEX idx_clients_email_trgm ON clients USING gin(email gin_trgm_ops);

-- Tasks
CREATE INDEX idx_tasks_tenant ON tasks(tenant_id);
CREATE INDEX idx_tasks_assigned_to ON tasks(assigned_to);
CREATE INDEX idx_tasks_status ON tasks(tenant_id, status);
CREATE INDEX idx_tasks_deleted ON tasks(tenant_id, deleted_at);

-- Itineraries
CREATE INDEX idx_itineraries_tenant ON itineraries(tenant_id);
CREATE INDEX idx_itineraries_source_hash ON itineraries(source_url_hash);
CREATE INDEX idx_itineraries_deleted ON itineraries(tenant_id, deleted_at);

-- Invoices
CREATE INDEX idx_invoices_tenant ON invoices(tenant_id);
CREATE INDEX idx_invoices_booking ON invoices(booking_id);
CREATE INDEX idx_invoices_deleted ON invoices(tenant_id, deleted_at);

-- Costing
CREATE INDEX idx_costing_itinerary ON costing_sheets(itinerary_id);
CREATE INDEX idx_costing_tenant ON costing_sheets(tenant_id);

-- Hotels
CREATE INDEX idx_hotels_destination ON hotels(destination);
CREATE INDEX idx_hotel_rates_hotel ON hotel_rates(hotel_id);
CREATE INDEX idx_hotel_rates_season ON hotel_rates(hotel_id, season);
CREATE INDEX idx_hotel_rates_dates ON hotel_rates(valid_from, valid_to);

-- Audit logs — critical for monitoring dashboard performance
CREATE INDEX idx_audit_tenant ON audit_logs(tenant_id);
CREATE INDEX idx_audit_user ON audit_logs(user_id);
CREATE INDEX idx_audit_table ON audit_logs(tenant_id, table_name);
CREATE INDEX idx_audit_created ON audit_logs(tenant_id, created_at DESC);
CREATE INDEX idx_audit_action ON audit_logs(tenant_id, action);

-- Error logs
CREATE INDEX idx_errors_tenant ON error_logs(tenant_id);
CREATE INDEX idx_errors_severity ON error_logs(severity, created_at DESC);
CREATE INDEX idx_errors_status ON error_logs(status, severity);
CREATE INDEX idx_errors_created ON error_logs(created_at DESC);

-- Heartbeats
CREATE INDEX idx_heartbeats_user_recent ON heartbeats(user_id, pinged_at DESC);
CREATE INDEX idx_heartbeats_tenant ON heartbeats(tenant_id, pinged_at DESC);

-- Notifications
CREATE INDEX idx_notifications_recipient ON notifications(recipient_id, created_at DESC);
CREATE INDEX idx_notifications_unread ON notifications(recipient_id, read_at);

-- Data flags
CREATE INDEX idx_flags_tenant_open ON data_flags(tenant_id, status);
CREATE INDEX idx_flags_user ON data_flags(tenant_id, user_id);

-- ─── 17. TRIGGERS & FUNCTIONS ────────────────────────────────

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply to all tables with updated_at
DO $$ DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'tenants','users','sessions','tasks','record_permissions',
    'notification_log','itineraries','bookings','clients',
    'invoices','payments','vehicles','guides','hotels','hotel_rates',
    'costing_sheets','data_flags','whatsapp_numbers'
  ]) LOOP
    EXECUTE format('
      CREATE TRIGGER trg_updated_at_%I
      BEFORE UPDATE ON %I
      FOR EACH ROW EXECUTE FUNCTION update_updated_at();
    ', t, t);
  END LOOP;
END $$;

-- ── AUDIT TRIGGER ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION write_audit_log()
RETURNS TRIGGER AS $$
DECLARE
  v_action    audit_action;
  v_old       JSONB := NULL;
  v_new       JSONB := NULL;
  v_diff      JSONB := NULL;
  v_record_id UUID;
BEGIN
  CASE TG_OP
    WHEN 'INSERT' THEN
      v_action := 'insert';
      v_new    := to_jsonb(NEW);
      v_record_id := (to_jsonb(NEW)->>'id')::UUID;
    WHEN 'UPDATE' THEN
      v_action := 'update';
      v_old    := to_jsonb(OLD);
      v_new    := to_jsonb(NEW);
      v_record_id := (to_jsonb(NEW)->>'id')::UUID;
      -- compute diff: only changed fields
      SELECT jsonb_object_agg(key, value)
      INTO   v_diff
      FROM   jsonb_each(v_new)
      WHERE  value IS DISTINCT FROM v_old->key
        AND  key NOT IN ('updated_at');
      -- detect soft delete
      IF (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) THEN
        v_action := 'delete';
      END IF;
    WHEN 'DELETE' THEN
      v_action := 'delete';
      v_old    := to_jsonb(OLD);
      v_record_id := (to_jsonb(OLD)->>'id')::UUID;
  END CASE;

  INSERT INTO audit_logs (
    tenant_id, user_id, user_role, user_email,
    action, table_name, record_id,
    old_data, new_data, diff,
    ip_address, user_agent, created_at
  ) VALUES (
    auth_tenant_id(),
    auth_user_id(),
    auth_role()::user_role,
    current_setting('request.jwt.claims', true)::json->>'email',
    v_action,
    TG_TABLE_NAME,
    v_record_id,
    v_old, v_new, v_diff,
    current_setting('request.headers', true)::json->>'x-real-ip',
    current_setting('request.headers', true)::json->>'user-agent',
    NOW()
  );

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Apply audit trigger to all key tables
DO $$ DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'bookings','clients','invoices','itineraries','tasks',
    'costing_sheets','vehicles','guides','payments','users',
    'record_permissions','hotels','hotel_rates'
  ]) LOOP
    EXECUTE format('
      CREATE TRIGGER trg_audit_%I
      AFTER INSERT OR UPDATE OR DELETE ON %I
      FOR EACH ROW EXECUTE FUNCTION write_audit_log();
    ', t, t);
  END LOOP;
END $$;

-- ── SOFT DELETE PURGE FUNCTION ──────────────────────────────
-- Called by Supabase Edge Function cron every hour
CREATE OR REPLACE FUNCTION purge_expired_soft_deletes()
RETURNS JSONB AS $$
DECLARE
  v_cutoff TIMESTAMPTZ := NOW() - INTERVAL '24 hours';
  v_counts JSONB := '{}';
  v_count  INTEGER;
BEGIN
  DELETE FROM bookings WHERE deleted_at IS NOT NULL AND deleted_at < v_cutoff;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('bookings', v_count);

  DELETE FROM clients WHERE deleted_at IS NOT NULL AND deleted_at < v_cutoff;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('clients', v_count);

  DELETE FROM itineraries WHERE deleted_at IS NOT NULL AND deleted_at < v_cutoff;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('itineraries', v_count);

  DELETE FROM invoices WHERE deleted_at IS NOT NULL AND deleted_at < v_cutoff;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('invoices', v_count);

  DELETE FROM costing_sheets WHERE deleted_at IS NOT NULL AND deleted_at < v_cutoff;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('costing_sheets', v_count);

  DELETE FROM tasks WHERE deleted_at IS NOT NULL AND deleted_at < v_cutoff;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('tasks', v_count);

  -- Log the purge
  INSERT INTO audit_logs (action, table_name, new_data, created_at)
  VALUES ('delete', 'purge_job', jsonb_build_object(
    'type', 'scheduled_purge', 'cutoff', v_cutoff, 'counts', v_counts
  ), NOW());

  RETURN v_counts;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ── FAKE DATA DETECTION FUNCTION ───────────────────────────
CREATE OR REPLACE FUNCTION detect_fake_data()
RETURNS TRIGGER AS $$
DECLARE
  v_flags     JSONB := '{}';
  v_flagged   BOOLEAN := false;
  v_form_time INTERVAL;
  v_dup_count INTEGER;
BEGIN
  -- 1. Speed anomaly — form submitted too fast
  IF (NEW.created_at - (current_setting('app.form_opened_at', true)::TIMESTAMPTZ)) < INTERVAL '4 seconds' THEN
    v_flags := v_flags || '{"speed_anomaly": true}';
    v_flagged := true;
  END IF;

  -- 2. Duplicate name in same session (clients table only)
  IF TG_TABLE_NAME = 'clients' THEN
    SELECT COUNT(*) INTO v_dup_count
    FROM clients
    WHERE tenant_id = NEW.tenant_id
      AND created_by = NEW.created_by
      AND created_at > NOW() - INTERVAL '1 hour'
      AND (
        similarity(full_name, NEW.full_name) > 0.8
        OR (email IS NOT NULL AND email = NEW.email)
        OR (phone IS NOT NULL AND phone = NEW.phone)
      );
    IF v_dup_count > 0 THEN
      v_flags := v_flags || jsonb_build_object('duplicate_pattern', true, 'dup_count', v_dup_count);
      v_flagged := true;
    END IF;
  END IF;

  -- 3. Patterned values — test/placeholder/sequential detection
  IF (
    NEW::TEXT ~* '\y(test|asdf|xxx|dummy|sample|lorem|qwerty|aaa|bbb|1234)\y'
    OR NEW::TEXT ~ '^\d+$'  -- all numeric name
  ) THEN
    v_flags := v_flags || '{"patterned_values": true}';
    v_flagged := true;
  END IF;

  -- Insert flag if any signal triggered
  IF v_flagged THEN
    INSERT INTO data_flags (
      tenant_id, user_id, table_name, record_id,
      flag_type, details, status, created_at
    ) VALUES (
      NEW.tenant_id,
      NEW.created_by,
      TG_TABLE_NAME,
      NEW.id,
      CASE
        WHEN v_flags ? 'speed_anomaly' THEN 'speed_anomaly'
        WHEN v_flags ? 'duplicate_pattern' THEN 'duplicate_pattern'
        ELSE 'patterned_values'
      END::flag_type,
      v_flags,
      'open',
      NOW()
    );
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Apply fake data detection to clients and bookings
CREATE TRIGGER trg_fake_data_clients
  AFTER INSERT ON clients
  FOR EACH ROW EXECUTE FUNCTION detect_fake_data();

CREATE TRIGGER trg_fake_data_bookings
  AFTER INSERT ON bookings
  FOR EACH ROW EXECUTE FUNCTION detect_fake_data();

-- ── BOOKING REFERENCE GENERATOR ────────────────────────────
CREATE OR REPLACE FUNCTION generate_booking_reference()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.reference IS NULL OR NEW.reference = '' THEN
    NEW.reference := 'BKG-' || TO_CHAR(NOW(), 'YYYY') || '-' ||
      LPAD(
        (SELECT COUNT(*) + 1 FROM bookings WHERE tenant_id = NEW.tenant_id)::TEXT,
        4, '0'
      );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_booking_reference
  BEFORE INSERT ON bookings
  FOR EACH ROW EXECUTE FUNCTION generate_booking_reference();

-- ── INVOICE REFERENCE GENERATOR ────────────────────────────
CREATE OR REPLACE FUNCTION generate_invoice_reference()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.reference IS NULL OR NEW.reference = '' THEN
    NEW.reference := 'INV-' || TO_CHAR(NOW(), 'YYYY') || '-' ||
      LPAD(
        (SELECT COUNT(*) + 1 FROM invoices WHERE tenant_id = NEW.tenant_id)::TEXT,
        4, '0'
      );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_invoice_reference
  BEFORE INSERT ON invoices
  FOR EACH ROW EXECUTE FUNCTION generate_invoice_reference();

-- ── SEAT COUNT UPDATER ──────────────────────────────────────
CREATE OR REPLACE FUNCTION update_seat_count()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN
    UPDATE tenants SET seats_used = seats_used + 1 WHERE id = NEW.tenant_id;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status != 'active' AND NEW.status = 'active' THEN
      UPDATE tenants SET seats_used = seats_used + 1 WHERE id = NEW.tenant_id;
    ELSIF OLD.status = 'active' AND NEW.status IN ('deactivated', 'suspended') THEN
      UPDATE tenants SET seats_used = GREATEST(0, seats_used - 1) WHERE id = NEW.tenant_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trg_seat_count
  AFTER INSERT OR UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_seat_count();

-- ── COSTING SHEET TOTALS ────────────────────────────────────
CREATE OR REPLACE FUNCTION recalculate_costing_total()
RETURNS TRIGGER AS $$
DECLARE
  v_subtotal    NUMERIC(12,2);
  v_markup_amt  NUMERIC(12,2);
  v_total_pax   INTEGER;
BEGIN
  SELECT COALESCE(SUM(total), 0)
  INTO   v_subtotal
  FROM   costing_line_items
  WHERE  costing_sheet_id = COALESCE(NEW.costing_sheet_id, OLD.costing_sheet_id);

  UPDATE costing_sheets
  SET
    subtotal      = v_subtotal,
    markup_amount = ROUND(v_subtotal * markup_pct / 100, 2),
    total         = ROUND(v_subtotal * (1 + markup_pct / 100), 2),
    per_person    = ROUND(
      v_subtotal * (1 + markup_pct / 100) /
      GREATEST(pax_adults + pax_children, 1),
      2
    ),
    updated_at    = NOW()
  WHERE id = COALESCE(NEW.costing_sheet_id, OLD.costing_sheet_id);

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trg_costing_total
  AFTER INSERT OR UPDATE OR DELETE ON costing_line_items
  FOR EACH ROW EXECUTE FUNCTION recalculate_costing_total();

-- ── COMPANY CODE GENERATOR ──────────────────────────────────
CREATE OR REPLACE FUNCTION generate_company_code()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.company_code IS NULL OR NEW.company_code = '' THEN
    NEW.company_code := UPPER(SUBSTRING(MD5(NEW.id::TEXT || NOW()::TEXT) FROM 1 FOR 8));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_company_code
  BEFORE INSERT ON tenants
  FOR EACH ROW EXECUTE FUNCTION generate_company_code();

-- ─── VIEWS FOR MONITORING ─────────────────────────────────

-- Director: live activity feed view
CREATE VIEW v_user_activity AS
SELECT
  al.id,
  al.tenant_id,
  al.user_id,
  u.full_name AS user_name,
  u.role AS user_role,
  al.action,
  al.table_name,
  al.record_id,
  al.diff,
  al.ip_address,
  al.created_at
FROM audit_logs al
LEFT JOIN users u ON u.id = al.user_id
WHERE al.created_at > NOW() - INTERVAL '7 days';

-- Director: idle users view
CREATE VIEW v_idle_users AS
SELECT
  u.id,
  u.tenant_id,
  u.full_name,
  u.role,
  u.email,
  s.logged_in_at,
  s.last_heartbeat_at,
  EXTRACT(EPOCH FROM (NOW() - s.last_heartbeat_at)) / 60 AS idle_minutes,
  CASE
    WHEN EXTRACT(EPOCH FROM (NOW() - s.last_heartbeat_at)) / 60 >= 45 THEN 'red'
    WHEN EXTRACT(EPOCH FROM (NOW() - s.last_heartbeat_at)) / 60 >= 15 THEN 'yellow'
    ELSE 'active'
  END AS idle_status
FROM sessions s
JOIN users u ON u.id = s.user_id
WHERE s.is_active = true
  AND s.last_heartbeat_at IS NOT NULL;

-- Owner: platform health view
CREATE VIEW v_platform_health AS
SELECT
  t.id AS tenant_id,
  t.name AS tenant_name,
  t.plan_tier,
  t.plan_type,
  t.seats_used,
  t.seat_limit,
  t.is_active,
  t.is_suspended,
  (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id AND u.status = 'active') AS active_users,
  (SELECT COUNT(*) FROM bookings b WHERE b.tenant_id = t.id AND b.deleted_at IS NULL) AS total_bookings,
  (SELECT COUNT(*) FROM error_logs e WHERE e.tenant_id = t.id AND e.status = 'open') AS open_errors,
  (SELECT MAX(al.created_at) FROM audit_logs al WHERE al.tenant_id = t.id) AS last_activity_at,
  t.created_at
FROM tenants t;
