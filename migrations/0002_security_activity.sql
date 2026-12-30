CREATE TABLE IF NOT EXISTS user_activity (
  chat_id TEXT NOT NULL REFERENCES groups(chat_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  timestamps_json TEXT NOT NULL DEFAULT '[]',
  last_text_hash TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_user_activity_updated ON user_activity(updated_at);
