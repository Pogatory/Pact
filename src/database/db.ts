import sqlite3 from 'sqlite3';
import path from 'path';

const dbPath = process.env.DATABASE_PATH || path.join(__dirname, '..', '..', 'database.sqlite');
let db: sqlite3.Database;

export function initDatabase(): void {
  db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
      console.error('Error opening database:', err);
    } else {
      console.log('Connected to SQLite database');
      createTables();
    }
  });
}

function createTables(): void {
  db.serialize(() => {
    // Sessions table - tracks voice channel sessions
    db.run(`
      CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        user_name TEXT,
        join_time DATETIME NOT NULL,
        leave_time DATETIME,
        duration_minutes INTEGER,
        task_description TEXT,
        task_id TEXT,
        task_name TEXT,
        task_start_time DATETIME,
        completed BOOLEAN DEFAULT 0,
        completion_type TEXT,
        completion_image_url TEXT,
        log_message_id TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Breaks table - tracks break sessions
    db.run(`
      CREATE TABLE IF NOT EXISTS breaks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        user_name TEXT,
        focus_duration_minutes INTEGER NOT NULL,
        break_duration_minutes INTEGER NOT NULL,
        break_type TEXT,
        start_time DATETIME NOT NULL,
        end_time DATETIME,
        returned_on_time BOOLEAN DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Reminders table - tracks sent reminders
    db.run(`
      CREATE TABLE IF NOT EXISTS reminders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        reminder_type TEXT NOT NULL,
        scheduled_time DATETIME NOT NULL,
        sent_time DATETIME,
        responded BOOLEAN DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // User stats cache table
    db.run(`
      CREATE TABLE IF NOT EXISTS user_stats (
        user_id TEXT PRIMARY KEY,
        total_focus_minutes INTEGER DEFAULT 0,
        total_sessions INTEGER DEFAULT 0,
        total_breaks INTEGER DEFAULT 0,
        strikes INTEGER DEFAULT 0,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // User settings table - for daily summaries and preferences
    db.run(`
      CREATE TABLE IF NOT EXISTS user_settings (
        user_id TEXT PRIMARY KEY,
        guild_id TEXT NOT NULL,
        daily_summary_time TEXT,
        daily_summary_channel_id TEXT,
        timezone TEXT DEFAULT 'UTC',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    console.log('Database tables initialized');
  });
}

export function getDb(): sqlite3.Database {
  return db;
}
