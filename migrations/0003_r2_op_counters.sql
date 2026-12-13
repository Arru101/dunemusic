-- R2 operation counters for free tier tracking (resets monthly)
CREATE TABLE IF NOT EXISTS r2_op_counters (
  month TEXT NOT NULL PRIMARY KEY,  -- e.g. '2026-12'
  class_a INTEGER NOT NULL DEFAULT 0,
  class_b INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
