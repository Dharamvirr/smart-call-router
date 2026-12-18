CREATE TABLE IF NOT EXISTS agents (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) UNIQUE NOT NULL,
  skills TEXT[] NOT NULL,
  languages TEXT[] NOT NULL,
  tier VARCHAR(10) NOT NULL DEFAULT 'L1' CHECK (tier IN ('L1', 'L2')),
  status VARCHAR(20) NOT NULL DEFAULT 'OFFLINE' CHECK (status IN ('OFFLINE', 'AVAILABLE', 'RINGING', 'ON_CALL', 'WRAP_UP')),
  active_calls_count INTEGER NOT NULL DEFAULT 0,
  total_calls_handled INTEGER NOT NULL DEFAULT 0,
  last_call_ended_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS calls (
  id SERIAL PRIMARY KEY,
  caller_name VARCHAR(100) NOT NULL,
  caller_phone VARCHAR(20),
  caller_tier VARCHAR(20) NOT NULL DEFAULT 'REGULAR' CHECK (caller_tier IN ('REGULAR', 'VIP')),
  required_skill VARCHAR(50) NOT NULL,
  language VARCHAR(30) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'RINGING', 'CONNECTED', 'COMPLETED', 'MISSED', 'REJECTED')),
  assigned_agent_id INTEGER REFERENCES agents(id) ON DELETE SET NULL,
  queued_at TIMESTAMPTZ DEFAULT NOW(),
  ringing_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  transcript TEXT,
  ai_summary TEXT,
  sentiment VARCHAR(32),
  action_items JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE calls ADD COLUMN IF NOT EXISTS transcript TEXT;
ALTER TABLE calls ADD COLUMN IF NOT EXISTS ai_summary TEXT;
ALTER TABLE calls ADD COLUMN IF NOT EXISTS sentiment VARCHAR(32);
ALTER TABLE calls ADD COLUMN IF NOT EXISTS action_items JSONB;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'calls'
      AND column_name = 'ai_summary'
      AND data_type <> 'text'
  ) THEN
    ALTER TABLE calls
      ALTER COLUMN ai_summary TYPE TEXT
      USING CASE
        WHEN ai_summary IS NULL THEN NULL
        WHEN jsonb_typeof(ai_summary) = 'string' THEN ai_summary #>> '{}'
        ELSE ai_summary::text
      END;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_agents_status ON agents(status);
CREATE INDEX IF NOT EXISTS idx_calls_status ON calls(status);
CREATE INDEX IF NOT EXISTS idx_calls_assigned_agent ON calls(assigned_agent_id);
