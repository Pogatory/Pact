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
        personal_channel_id TEXT,
        timezone TEXT DEFAULT 'UTC',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Calendar changes table - tracks modifications to calendar events
    db.run(`
      CREATE TABLE IF NOT EXISTS calendar_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        event_title TEXT,
        change_type TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        detected_at DATETIME NOT NULL,
        change_group_id TEXT,
        justification TEXT,
        justification_message_id TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Habit submissions table - tracks daily habit tracker submissions
    db.run(`
      CREATE TABLE IF NOT EXISTS habit_submissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        submission_time DATETIME NOT NULL,
        image_url TEXT NOT NULL,
        tokens_earned INTEGER DEFAULT 0,
        is_late BOOLEAN DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // User tokens table - tracks token balances
    db.run(`
      CREATE TABLE IF NOT EXISTS user_tokens (
        user_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        tokens INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, guild_id)
      )
    `);

    // Habit settings table - user configuration for habit submission times
    db.run(`
      CREATE TABLE IF NOT EXISTS habit_settings (
        user_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        early_time_minutes INTEGER,
        late_time_minutes INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, guild_id)
      )
    `);

    // Token spending table - tracks token expenditures
    db.run(`
      CREATE TABLE IF NOT EXISTS token_spending (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        amount INTEGER NOT NULL,
        reason TEXT,
        spent_at DATETIME NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Migrate existing tables - add new columns if they don't exist
    db.all("PRAGMA table_info(user_settings)", [], (err, columns: any[]) => {
      if (!err && columns) {
        const hasPersonalChannel = columns.some(col => col.name === 'personal_channel_id');
        if (!hasPersonalChannel) {
          db.run("ALTER TABLE user_settings ADD COLUMN personal_channel_id TEXT", (err) => {
            if (err) console.error('Error adding personal_channel_id column:', err);
            else console.log('Added personal_channel_id column to user_settings');
          });
        }
      }
    });

    db.all("PRAGMA table_info(calendar_changes)", [], (err, columns: any[]) => {
      if (!err && columns) {
        const hasJustificationMessageId = columns.some(col => col.name === 'justification_message_id');
        if (!hasJustificationMessageId) {
          db.run("ALTER TABLE calendar_changes ADD COLUMN justification_message_id TEXT", (err) => {
            if (err) console.error('Error adding justification_message_id column:', err);
            else console.log('Added justification_message_id column to calendar_changes');
          });
        }
      }
    });

    console.log('Database tables initialized');
  });
}

export function getDb(): sqlite3.Database {
  return db;
}
