import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { initialCourses } from './catalog.js';

export const now = () => new Date().toISOString();
export const digest = value => createHash('sha256').update(value).digest('hex');
export const encodePassword = password => {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
};

export function checkPassword(password, encoded) {
  const [salt, hash] = encoded.split(':');
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(hash, 'hex'));
}

export function transaction(db, write) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = write();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(path, { username, password }) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY, draft TEXT NOT NULL, published TEXT, revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin','staff')), active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL,
      data TEXT NOT NULL, revision INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS leads_created ON leads(created_at);
    CREATE TABLE IF NOT EXISTS views (
      day TEXT NOT NULL, course_id TEXT NOT NULL REFERENCES courses(id), count INTEGER NOT NULL,
      PRIMARY KEY(day, course_id)
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads(id), kind TEXT NOT NULL,
      payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      next_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS notification_due ON notifications(state, next_at);
  `);
  transaction(db, () => {
    const seed = db.prepare("INSERT OR IGNORE INTO metadata(key) VALUES ('catalog-official-site-v2')").run();
    if (seed.changes) {
      const upsert = db.prepare(`INSERT INTO courses VALUES (?, ?, ?, 1)
        ON CONFLICT(id) DO UPDATE SET draft = excluded.draft, published = excluded.published, revision = courses.revision + 1
        WHERE courses.revision = 1`);
      for (const course of initialCourses) {
        const json = JSON.stringify(course);
        upsert.run(course.id, json, json);
      }
      db.prepare(`UPDATE courses SET draft = json_set(draft, '$.status', 'archived'), published = NULL, revision = revision + 1
        WHERE id = 'unity' AND revision = 1`).run();
    }
    if (!db.prepare('SELECT 1 FROM users LIMIT 1').get() && password) {
      if (!/^[a-z0-9._-]{3,48}$/.test(username) || password.length < 14 || password.length > 200) {
        throw new Error('Проверьте ADMIN_USERNAME и ADMIN_PASSWORD в .env');
      }
      db.prepare("INSERT INTO users (username, hash, role) VALUES (?, ?, 'admin')").run(username, encodePassword(password));
    }
  });
  return db;
}

export function courseEntry(row) {
  return row && {
    id: row.id, draft: JSON.parse(row.draft),
    published: row.published ? JSON.parse(row.published) : null, revision: row.revision,
  };
}

export function leadEntry(row) {
  return row && { ...JSON.parse(row.data), id: row.id, createdAt: row.created_at, revision: row.revision };
}
