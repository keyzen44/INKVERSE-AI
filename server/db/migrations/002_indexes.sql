-- Inkverse AI performance indexes (migration 002)

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
CREATE INDEX IF NOT EXISTS idx_novels_owner ON novels(owner_id);
CREATE INDEX IF NOT EXISTS idx_novels_visibility ON novels(visibility);
CREATE INDEX IF NOT EXISTS idx_journal_owner ON journal_entries(owner_id);
CREATE INDEX IF NOT EXISTS idx_journal_privacy ON journal_entries(privacy);
CREATE INDEX IF NOT EXISTS idx_reading_novel ON reading_progress(novel_id);
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(lower(email));
