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
      db.configure('busyTimeout', 5000);
      db.run('PRAGMA journal_mode = WAL');
      db.run('PRAGMA synchronous = NORMAL');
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
        completion_note TEXT,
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
        last_summary_date TEXT,
        dm_summary_enabled BOOLEAN DEFAULT 0,
        last_productivity_review_date TEXT,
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

    // Fleeting notes - personal notes with reminder notifications via DM
    db.run(`
      CREATE TABLE IF NOT EXISTS fleeting_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        guild_id TEXT,
        content TEXT NOT NULL,
        priority TEXT DEFAULT 'medium',
        status TEXT DEFAULT 'active',
        reminder_at TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Accountability settings - per-user productivity guardrails
    db.run(`
      CREATE TABLE IF NOT EXISTS accountability_settings (
        user_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        enabled BOOLEAN DEFAULT 1,
        completion_threshold INTEGER DEFAULT 80,
        start_grace_minutes INTEGER DEFAULT 15,
        daily_check_time TEXT DEFAULT '20:00',
        not_started_enabled BOOLEAN DEFAULT 1,
        completion_rate_enabled BOOLEAN DEFAULT 1,
        habit_missed_enabled BOOLEAN DEFAULT 0,
        lockdown_until TEXT,
        lockdown_started_at TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, guild_id)
      )
    `);

    // Accountability links - mutual partner links created after DM approval
    db.run(`
      CREATE TABLE IF NOT EXISTS accountability_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        partner_user_id TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        accepted_at DATETIME,
        UNIQUE (user_id, partner_user_id)
      )
    `);

    // Deduplication table for accountability notifications
    db.run(`
      CREATE TABLE IF NOT EXISTS accountability_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        alert_key TEXT NOT NULL,
        alert_type TEXT NOT NULL,
        sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (user_id, alert_key)
      )
    `);

    // Toggle for the separate custom habit tracker
    db.run(`
      CREATE TABLE IF NOT EXISTS habit_system_settings (
        user_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        enabled BOOLEAN DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, guild_id)
      )
    `);

    // User-defined habits with streak state
    db.run(`
      CREATE TABLE IF NOT EXISTS habit_definitions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        completion_time_minutes INTEGER,
        current_streak INTEGER DEFAULT 0,
        consecutive_misses INTEGER DEFAULT 0,
        start_date TEXT NOT NULL,
        last_streak_date TEXT,
        active BOOLEAN DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Completed custom habits per local date
    db.run(`
      CREATE TABLE IF NOT EXISTS habit_completions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        habit_id INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        completed_at TEXT NOT NULL,
        on_time BOOLEAN,
        proof_verified BOOLEAN,
        proof_image_url TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (habit_id, date_key)
      )
    `);

    // Indexes for the queries that run on every session/paginated stats view
    db.run('CREATE INDEX IF NOT EXISTS idx_sessions_user_join ON sessions(user_id, join_time)');
    db.run('CREATE INDEX IF NOT EXISTS idx_sessions_open ON sessions(user_id, leave_time)');
    db.run('CREATE INDEX IF NOT EXISTS idx_sessions_join_time ON sessions(join_time)');
    db.run('CREATE INDEX IF NOT EXISTS idx_breaks_user_start ON breaks(user_id, start_time)');
    db.run('CREATE INDEX IF NOT EXISTS idx_calendar_changes_user_detected ON calendar_changes(user_id, detected_at)');
    db.run('CREATE INDEX IF NOT EXISTS idx_habit_submissions_user ON habit_submissions(user_id, guild_id, submission_time)');
    db.run('CREATE INDEX IF NOT EXISTS idx_fleeting_notes_user_status ON fleeting_notes(user_id, status)');
    db.run('CREATE INDEX IF NOT EXISTS idx_accountability_links_user ON accountability_links(user_id, status)');
    db.run('CREATE INDEX IF NOT EXISTS idx_accountability_links_partner ON accountability_links(partner_user_id, status)');
    db.run('CREATE INDEX IF NOT EXISTS idx_habit_definitions_user ON habit_definitions(user_id, guild_id, active)');
    db.run('CREATE INDEX IF NOT EXISTS idx_habit_completions_user_date ON habit_completions(user_id, guild_id, date_key)');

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
        const hasLastSummaryDate = columns.some(col => col.name === 'last_summary_date');
        if (!hasLastSummaryDate) {
          db.run("ALTER TABLE user_settings ADD COLUMN last_summary_date TEXT", (err) => {
            if (err) console.error('Error adding last_summary_date column:', err);
            else console.log('Added last_summary_date column to user_settings');
          });
        }
        const hasDmSummaryEnabled = columns.some(col => col.name === 'dm_summary_enabled');
        if (!hasDmSummaryEnabled) {
          db.run("ALTER TABLE user_settings ADD COLUMN dm_summary_enabled BOOLEAN DEFAULT 0", (err) => {
            if (err) console.error('Error adding dm_summary_enabled column:', err);
            else console.log('Added dm_summary_enabled column to user_settings');
          });
        }
        const hasLastProductivityReview = columns.some(col => col.name === 'last_productivity_review_date');
        if (!hasLastProductivityReview) {
          db.run("ALTER TABLE user_settings ADD COLUMN last_productivity_review_date TEXT", (err) => {
            if (err) console.error('Error adding last_productivity_review_date column:', err);
            else console.log('Added last_productivity_review_date column to user_settings');
          });
        }
      }
    });

    db.all("PRAGMA table_info(sessions)", [], (err, columns: any[]) => {
      if (!err && columns) {
        const hasCompletionNote = columns.some(col => col.name === 'completion_note');
        if (!hasCompletionNote) {
          db.run("ALTER TABLE sessions ADD COLUMN completion_note TEXT", (err) => {
            if (err) console.error('Error adding completion_note column to sessions:', err);
            else console.log('Added completion_note column to sessions');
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

    // Fleeting notes migration: old update_at check-ins become reminder_at;
    // the separate ping-only reminder_at column is retired.
    db.all("PRAGMA table_info(fleeting_notes)", [], (err, columns: any[]) => {
      if (!err && columns) {
        const hasUpdateAt = columns.some(col => col.name === 'update_at');
        db.serialize(() => {
          if (hasUpdateAt) {
            db.run("UPDATE fleeting_notes SET reminder_at = update_at WHERE update_at IS NOT NULL");
            db.run('DROP INDEX IF EXISTS idx_fleeting_notes_due');
            db.run('ALTER TABLE fleeting_notes DROP COLUMN update_at', (dropErr) => {
              if (dropErr) console.error('Error dropping update_at column:', dropErr);
              else console.log('Migrated fleeting_notes update_at into reminder_at');
            });
          }
          db.run('CREATE INDEX IF NOT EXISTS idx_fleeting_notes_due ON fleeting_notes(status, reminder_at)');
        });
      }
    });

    console.log('Database tables initialized');
  });
}

export function getDb(): sqlite3.Database {
  return db;
}
