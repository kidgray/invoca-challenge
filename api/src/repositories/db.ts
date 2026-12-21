import Database from 'better-sqlite3';

export type Db = Database.Database;

/**
 * A brand-new in-memory database with the schema of design §12.1. Every call
 * returns an independent database, which is how a reload reseeds from scratch.
 * Booleans are 0/1 and timestamps are ISO strings (UTC `Z` strings sort correctly).
 */
export function createDatabase(): Db {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE campaigns (
      campaign_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      channel TEXT NOT NULL,
      daily_budget_usd REAL NOT NULL
    );
    CREATE TABLE locations (
      location_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      timezone TEXT NOT NULL
    );
    CREATE TABLE calls (
      call_id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL,
      duration_seconds INTEGER NOT NULL,
      caller_number_hash TEXT NOT NULL,
      tracking_number TEXT NOT NULL,
      campaign_id TEXT REFERENCES campaigns(campaign_id),
      marketing_channel TEXT NOT NULL,
      location_id TEXT NOT NULL REFERENCES locations(location_id),
      answered INTEGER NOT NULL,
      outcome TEXT,
      revenue_usd REAL,
      agent_id TEXT,
      updated_at TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      last_seq INTEGER
    );
    CREATE TABLE call_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      call_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      change TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE INDEX idx_calls_started_at ON calls(started_at);
    CREATE INDEX idx_calls_channel_campaign ON calls(marketing_channel, campaign_id);
    CREATE INDEX idx_call_events_call_id ON call_events(call_id);
  `);
  return db;
}
