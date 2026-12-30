CREATE TABLE IF NOT EXISTS music_library (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_unique_id TEXT NOT NULL UNIQUE,
  file_id TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('audio','document')),
  mime_type TEXT,
  file_name TEXT,
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  uploaded_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_music_library_title ON music_library(normalized_title);
