-- Inkverse AI core schema (migration 001)
-- The application store document is persisted in inkverse_store.data (jsonb)
-- so the existing branch-scoped story model keeps working unchanged, while
-- multi-user identity tables below are proper relational tables with FKs.
-- Future migrations may normalize novels/journals out of the document.

CREATE TABLE IF NOT EXISTS inkverse_migrations (
  version     text PRIMARY KEY,
  name        text NOT NULL,
  applied_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS inkverse_store (
  id              integer PRIMARY KEY CHECK (id = 1),
  schema_version  integer NOT NULL DEFAULT 2,
  data            jsonb NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id             text PRIMARY KEY,
  email          text NOT NULL UNIQUE,
  name           text NOT NULL,
  pen_name       text NOT NULL DEFAULT '',
  password_salt  text NOT NULL,
  password_hash  text NOT NULL,
  role           text NOT NULL DEFAULT 'both' CHECK (role IN ('writer', 'reader', 'both')),
  bio            text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  text PRIMARY KEY,
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash  text PRIMARY KEY,
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS novels (
  id           text PRIMARY KEY,
  owner_id     text,
  title        text NOT NULL,
  genre        text NOT NULL DEFAULT '',
  visibility   text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public')),
  publication  jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id         text PRIMARY KEY,
  owner_id   text NOT NULL,
  privacy    text NOT NULL DEFAULT 'private' CHECK (privacy IN ('private', 'shared', 'public')),
  entry_date date,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reading_progress (
  user_id     text NOT NULL,
  novel_id    text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  chapter_id  text,
  progress    numeric NOT NULL DEFAULT 0,
  bookmarked  boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, novel_id)
);
