import { getCalendarClient } from './googleAuth';
import { getDb } from '../database/db';
import { dbAll, dbGet, dbRun } from '../database/helpers';
import { isFeatureEnabled } from '../utils/featureFlags';

export interface RealityCalendarRow {
  user_id: string;
  guild_id?: string | null;
  calendar_id?: string | null;
  enabled: number;
}

export async function getRealityCalendar(userId: string): Promise<RealityCalendarRow | undefined> {
  return dbGet<RealityCalendarRow>(getDb(), 'SELECT * FROM reality_calendars WHERE user_id = ?', [userId]);
}

export async function setRealityCalendar(
  userId: string,
  guildId: string,
  calendarId: string | null,
  enabled: boolean
): Promise<void> {
  await dbRun(
    getDb(),
    `INSERT INTO reality_calendars (user_id, guild_id, calendar_id, enabled, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       guild_id = excluded.guild_id,
       calendar_id = excluded.calendar_id,
       enabled = excluded.enabled,
       updated_at = datetime('now')`,
    [userId, guildId, calendarId, enabled ? 1 : 0]
  );
}

function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

/**
 * Write an ended focus session to the user's separately linked reality calendar.
 * No-op unless the realityCalendarEnabled flag is on and a calendar is configured.
 */
export async function createRealityCalendarEvent(
  guildId: string,
  userId: string,
  session: any,
  endTime: Date,
  durationMinutes: number,
  completionType: string = 'finished'
): Promise<void> {
  if (!(await isFeatureEnabled(userId, 'realityCalendarEnabled'))) return;
  const row = await getRealityCalendar(userId);
  if (!row || !Number(row.enabled) || !row.calendar_id) return;

  const startTime = new Date(session.join_time);
  const breaks = await dbAll<any>(
    getDb(),
    `SELECT start_time, end_time, break_duration_minutes, reason FROM breaks
     WHERE user_id = ?
       AND datetime(start_time) >= datetime(?)
       AND datetime(start_time) <= datetime(?)`,
    [userId, startTime.toISOString(), endTime.toISOString()]
  );

  let breakMinutes = 0;
  const breakLines: string[] = [];
  for (const brk of breaks) {
    const bStart = new Date(brk.start_time).getTime();
    const bEnd = brk.end_time ? new Date(brk.end_time).getTime() : endTime.getTime();
    if (!isFinite(bStart) || !isFinite(bEnd) || bEnd <= bStart) continue;
    breakMinutes += Math.floor((bEnd - bStart) / 60000);
    const mins = Math.floor((bEnd - bStart) / 60000);
    breakLines.push(`- ${mins}m${brk.reason ? `: ${brk.reason}` : ''}`);
  }

  const descriptionLines = [
    `Focus duration: ${formatDuration(durationMinutes)}`,
    `Break time: ${formatDuration(breakMinutes)}`,
    `Completion: ${completionType}`,
    ...(breakLines.length ? ['Breaks:', ...breakLines] : []),
    session.task_name ? `Task: ${session.task_name}` : undefined,
    session.completion_note ? `Note: ${session.completion_note}` : undefined,
  ].filter(Boolean) as string[];

  const calendar = await getCalendarClient();
  await calendar.events.insert({
    calendarId: row.calendar_id,
    requestBody: {
      summary: session.task_name || 'Focus session',
      description: descriptionLines.join('\n').slice(0, 8000),
      start: { dateTime: startTime.toISOString() },
      end: { dateTime: endTime.toISOString() },
    },
  });
}
