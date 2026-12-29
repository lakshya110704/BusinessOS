-- The khata: what a shop owner says out loud, one row per entry.
--
-- Every door into the product (the voice app today, WhatsApp voice notes next)
-- writes here. Balances are always computed from entries, never stored. Entries are
-- never deleted: a mistake is voided, so the history stays honest.
--
-- Idempotent: setup_db.py replays every migration.

-- A shop's customers, as the owner names them. Separate from `contacts`, which is
-- keyed by phone number; a khata customer often has no number.
CREATE TABLE IF NOT EXISTS khata_customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,              -- lower(trim(name)): "Sharma ji" = "sharma ji"
  phone_number TEXT,                   -- +91XXXXXXXXXX, optional
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, name_key),
  UNIQUE (business_id, id)             -- target of the same-shop foreign key below
);

-- The id comes from the phone, so re-sending an entry can never record it twice.
-- It is unique per shop, so one shop can never collide with or probe another's ids.
CREATE TABLE IF NOT EXISTS khata_entries (
  business_id UUID NOT NULL REFERENCES businesses(id),
  id UUID NOT NULL,
  customer_id UUID,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('udhaar', 'jama', 'sale')),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  item TEXT,
  quantity NUMERIC(12, 3),
  unit TEXT,
  source TEXT NOT NULL DEFAULT 'app',
  occurred_at TIMESTAMPTZ NOT NULL,    -- when the owner said it (may sync later)
  voided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, customer_id) REFERENCES khata_customers (business_id, id),
  CHECK (entry_type = 'sale' OR customer_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_khata_entries_shop ON khata_entries(business_id, occurred_at DESC);

-- Private links that open one shop's khata. Only the SHA-256 of the token is stored.
CREATE TABLE IF NOT EXISTS khata_access (
  token_hash TEXT PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES businesses(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

ALTER TABLE khata_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE khata_entries   ENABLE ROW LEVEL SECURITY;
ALTER TABLE khata_access    ENABLE ROW LEVEL SECURITY;

-- Save what a phone has queued and return the shop's whole khata, in one transaction.
-- One JSON result also avoids PostgREST's 1000-row cap, which would silently shorten
-- the khata and make balances wrong.
CREATE OR REPLACE FUNCTION khata_sync(
  p_business_id UUID, p_customers JSONB, p_entries JSONB, p_voids JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  INSERT INTO khata_customers (business_id, name, name_key)
  SELECT DISTINCT ON (lower(btrim(n))) p_business_id, btrim(n), lower(btrim(n))
  FROM (
    SELECT c->>'name' AS n FROM jsonb_array_elements(p_customers) c
    UNION ALL
    SELECT e->>'customer' FROM jsonb_array_elements(p_entries) e
  ) names
  WHERE btrim(coalesce(n, '')) <> ''
  ON CONFLICT (business_id, name_key) DO NOTHING;

  UPDATE khata_customers k
  SET phone_number = c->>'phone'
  FROM jsonb_array_elements(p_customers) c
  WHERE k.business_id = p_business_id
    AND k.name_key = lower(btrim(c->>'name'))
    AND coalesce(c->>'phone', '') <> '';

  INSERT INTO khata_entries
    (business_id, id, customer_id, entry_type, amount, item, quantity, unit, source, occurred_at)
  SELECT p_business_id, (e->>'id')::uuid, k.id, e->>'type', (e->>'amount')::numeric,
         e->>'item', (e->>'qty')::numeric, e->>'unit', coalesce(e->>'source', 'app'),
         (e->>'occurred_at')::timestamptz
  FROM jsonb_array_elements(p_entries) e
  LEFT JOIN khata_customers k
    ON k.business_id = p_business_id AND k.name_key = lower(btrim(e->>'customer'))
  ON CONFLICT (business_id, id) DO NOTHING;

  UPDATE khata_entries
  SET voided_at = NOW()
  WHERE business_id = p_business_id
    AND voided_at IS NULL
    AND id IN (SELECT v::uuid FROM jsonb_array_elements_text(p_voids) v);

  RETURN jsonb_build_object(
    'customers', coalesce((
      SELECT jsonb_agg(jsonb_build_object('name', name, 'phone', coalesce(phone_number, ''))
                       ORDER BY created_at, name)
      FROM khata_customers WHERE business_id = p_business_id), '[]'::jsonb),
    'entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', e.id, 'type', e.entry_type, 'customer', k.name, 'amount', e.amount,
               'item', e.item, 'qty', e.quantity, 'unit', e.unit,
               'ts', floor(extract(epoch FROM e.occurred_at) * 1000)::bigint,
               'voided', e.voided_at IS NOT NULL) ORDER BY e.occurred_at, e.id)
      FROM khata_entries e LEFT JOIN khata_customers k ON k.id = e.customer_id
      WHERE e.business_id = p_business_id), '[]'::jsonb)
  );
END $$;

-- Supabase lets the public API call new functions by default. Only the server may.
REVOKE ALL ON FUNCTION khata_sync(UUID, JSONB, JSONB, JSONB) FROM PUBLIC;
DO $$ BEGIN
  REVOKE ALL ON FUNCTION khata_sync(UUID, JSONB, JSONB, JSONB) FROM anon, authenticated;
  GRANT EXECUTE ON FUNCTION khata_sync(UUID, JSONB, JSONB, JSONB) TO service_role;
EXCEPTION WHEN undefined_object THEN NULL;  -- plain Postgres has no Supabase roles
END $$;
