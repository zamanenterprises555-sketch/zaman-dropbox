PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  parent_phone TEXT NOT NULL DEFAULT '',
  parent_pin TEXT NOT NULL DEFAULT '',
  is_blocked INTEGER NOT NULL DEFAULT 0,
  joined_ist_date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  post_type TEXT NOT NULL DEFAULT 'qa' CHECK(post_type IN ('qa', 'image_qa', 'video_exp')),
  ist_date TEXT NOT NULL,
  title TEXT NOT NULL,
  note TEXT NOT NULL,
  video_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS post_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  data_url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS daily_overrides (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  ist_date TEXT NOT NULL,
  override_points INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (student_id, ist_date)
);

CREATE TABLE IF NOT EXISTS parent_views (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  ist_date TEXT NOT NULL,
  first_viewed_at TEXT NOT NULL,
  last_viewed_at TEXT NOT NULL,
  view_count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (student_id, ist_date)
);

CREATE TABLE IF NOT EXISTS parent_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK(sender IN ('admin', 'parent')),
  message TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_students_parent_phone ON students(parent_phone);
CREATE INDEX IF NOT EXISTS idx_posts_student_id ON posts(student_id);
CREATE INDEX IF NOT EXISTS idx_posts_student_date ON posts(student_id, ist_date);
CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_post_images_post_id ON post_images(post_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_daily_overrides_student ON daily_overrides(student_id);
CREATE INDEX IF NOT EXISTS idx_parent_views_student ON parent_views(student_id, ist_date);
CREATE INDEX IF NOT EXISTS idx_parent_messages_student_id ON parent_messages(student_id, created_at ASC);
