import { getDb } from './db';
import { VoiceSession, Break, UserStatsQuery } from '../types';

// Log voice session start
export function logSessionStart(userId: string, userName: string): Promise<number> {
  const db = getDb();
  return new Promise((resolve, reject) => {
    db.run(
      'INSERT INTO sessions (user_id, user_name, join_time) VALUES (?, ?, ?)',
      [userId, userName, new Date().toISOString()],
      function(err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
}

// Log voice session end
export function logSessionEnd(userId: string): Promise<number> {
  const db = getDb();
  return new Promise((resolve, reject) => {
    const now = new Date().toISOString();
    db.run(
      `UPDATE sessions 
       SET leave_time = ?,
           duration_minutes = CAST((julianday(?) - julianday(join_time)) * 24 * 60 AS INTEGER)
       WHERE id = (
         SELECT id FROM sessions 
         WHERE user_id = ? AND leave_time IS NULL AND completion_type IS NOT NULL
         ORDER BY join_time DESC 
         LIMIT 1
       )`,
      [now, now, userId],
      function(err) {
        if (err) reject(err);
        else resolve(this.changes);
      }
    );
  });
}

// Get active session for user
export function getActiveSession(userId: string): Promise<VoiceSession | undefined> {
  const db = getDb();
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT * FROM sessions WHERE user_id = ? AND leave_time IS NULL ORDER BY join_time DESC LIMIT 1',
      [userId],
      (err, row: VoiceSession) => {
        if (err) reject(err);
        else resolve(row);
      }
    );
  });
}

// Log break start
export function logBreakStart(
  userId: string,
  userName: string,
  focusDuration: number,
  breakDuration: number,
  breakType: string
): Promise<number> {
  const db = getDb();
  return new Promise((resolve, reject) => {
    db.run(
      'INSERT INTO breaks (user_id, user_name, focus_duration_minutes, break_duration_minutes, break_type, start_time) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, userName, focusDuration, breakDuration, breakType, new Date().toISOString()],
      function(err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
}

// Log break end
export function logBreakEnd(userId: string, returnedOnTime: boolean): Promise<number> {
  const db = getDb();
  return new Promise((resolve, reject) => {
    const now = new Date().toISOString();
    db.run(
      `UPDATE breaks 
       SET end_time = ?, returned_on_time = ?
       WHERE id = (
         SELECT id FROM breaks 
         WHERE user_id = ? AND end_time IS NULL 
         ORDER BY start_time DESC 
         LIMIT 1
       )`,
      [now, returnedOnTime ? 1 : 0, userId],
      function(err) {
        if (err) reject(err);
        else resolve(this.changes);
      }
    );
  });
}

// Get active break for user
export function getActiveBreak(userId: string): Promise<Break | undefined> {
  const db = getDb();
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT * FROM breaks WHERE user_id = ? AND end_time IS NULL ORDER BY start_time DESC LIMIT 1',
      [userId],
      (err, row: Break) => {
        if (err) reject(err);
        else resolve(row);
      }
    );
  });
}

// Get user statistics
export function getUserStats(userId: string): Promise<UserStatsQuery> {
  const db = getDb();
  return new Promise((resolve, reject) => {
    db.get(
      `SELECT 
        COUNT(*) as total_sessions,
        SUM(duration_minutes) as total_minutes,
        AVG(duration_minutes) as avg_session_minutes,
        SUM(CASE WHEN completed = 1 THEN 1 ELSE 0 END) as completed_sessions
       FROM sessions 
       WHERE user_id = ? AND leave_time IS NOT NULL`,
      [userId],
      (err, row: UserStatsQuery) => {
        if (err) reject(err);
        else resolve(row);
      }
    );
  });
}

// Get recent sessions
export function getRecentSessions(userId: string, limit: number = 10): Promise<VoiceSession[]> {
  const db = getDb();
  return new Promise((resolve, reject) => {
    db.all(
      'SELECT * FROM sessions WHERE user_id = ? ORDER BY join_time DESC LIMIT ?',
      [userId, limit],
      (err, rows: VoiceSession[]) => {
        if (err) reject(err);
        else resolve(rows);
      }
    );
  });
}
