CREATE TABLE IF NOT EXISTS group_members (
  chat_id TEXT NOT NULL REFERENCES groups(chat_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  username TEXT,
  display_name TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_group_members_username ON group_members(chat_id, username);
