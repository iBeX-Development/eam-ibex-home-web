CREATE TABLE IF NOT EXISTS vibration_user_profiles (
  user_id TEXT PRIMARY KEY NOT NULL,
  lang TEXT NOT NULL DEFAULT 'mn' CHECK (lang IN ('mn', 'en')),
  theme TEXT NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS vibration_user_sign_ins (
  user_id TEXT NOT NULL REFERENCES vibration_user_profiles (user_id),
  session_id TEXT NOT NULL,
  signed_in_at TEXT NOT NULL,
  PRIMARY KEY (user_id, session_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS vibration_user_sign_ins_latest ON vibration_user_sign_ins (user_id, signed_in_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS vibration_ai_settings (
  user_id TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  gateway TEXT NOT NULL,
  encrypted_key TEXT NOT NULL,
  revision TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS vibration_ai_requests (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS vibration_ai_requests_recent ON vibration_ai_requests (user_id, created_at);
--> statement-breakpoint
ALTER TABLE vibration_user_profiles ADD COLUMN display_name TEXT;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS vibration_workspace_owner (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  user_id TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS vibration_workspace_roles (
  user_id TEXT PRIMARY KEY REFERENCES vibration_user_profiles(user_id),
  role TEXT NOT NULL CHECK (role IN ('operator', 'analyst', 'admin'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS vibration_workspace_role_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'operator', 'analyst', 'admin')),
  created_at TEXT NOT NULL
);
