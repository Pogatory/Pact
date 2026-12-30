import { getDb } from '../database/db';
import { dbAll, dbGet, dbRun } from '../database/helpers';
import { loadConfig } from '../utils/config';
import { formatNoteDateTime, parseUserDateTime } from '../utils/timeParsing';
import { addDaysToDateKey, getDayBoundsInTimeZone, getUserTimeZone, zonedDateTimeToUtcForDateKey } from '../utils/timezone';
import { getCalendarEvents } from './calendarService';
import { getUserStatsData } from './statsService';
import {
  addHabit,
  completeHabit,
  formatMinutesAsHHMM,
  getActiveHabits,
  getTodayCompletion,
  isHabitSystemEnabled,
  parseHHMMToMinutes,
} from './customHabitService';

export interface AiToolContext {
  userId: string;
  guildId: string;
}

export function getAiToolDefinitions(): any[] {
  return [
    {
      type: 'function',
      function: {
        name: 'add_fleeting_note',
        description: 'Create a fleeting note for the current user, with an optional reminder date that DMs the note with clear/delay buttons.',
        parameters: {
          type: 'object',
          properties: {
            content: { type: 'string', description: 'Note text' },
            reminder: { type: 'string', description: 'Optional reminder date/time, e.g. "in 2h", "tomorrow 09:00", "2026-01-02 18:30"' },
            priority: { type: 'string', enum: ['low', 'medium', 'high'], description: 'Note priority' },
          },
          required: ['content'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_fleeting_notes',
        description: 'List the current user\'s fleeting notes, optionally filtered by creation date range.',
        parameters: {
          type: 'object',
          properties: {
            include_cleared: { type: 'boolean', description: 'Include cleared notes too' },
            from: { type: 'string', description: 'Optional start date/time (inclusive), e.g. "2026-01-02" or "yesterday"' },
            to: { type: 'string', description: 'Optional end date/time (inclusive for date-only values)' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'clear_fleeting_notes',
        description: 'Mark the current user\'s active fleeting notes as cleared, optionally only notes created from/after a date or up to a date.',
        parameters: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'Optional start date/time (inclusive), e.g. "2026-01-02"' },
            to: { type: 'string', description: 'Optional end date/time (inclusive for date-only values)' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_fleeting_note',
        description: 'Edit one of the current user\'s fleeting notes by ID (content, priority, or reminder date).',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: 'Note ID from list_fleeting_notes' },
            content: { type: 'string', description: 'New note text' },
            priority: { type: 'string', enum: ['low', 'medium', 'high'], description: 'New priority' },
            reminder: { type: 'string', description: 'New reminder date/time, or "none" to clear it' },
          },
          required: ['id'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_productivity_insights',
        description: 'Get detailed focus/productivity analytics for the current user, including most productive time of day, weekday patterns, trends, breaks, and top tasks.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_focus_progress',
        description: 'Get the current user\'s focus session statistics and progress summary.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_today_calendar_tasks',
        description: 'Get today\'s timed calendar tasks for the current user.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'add_habit',
        description: 'Add a habit to the current user\'s custom habit tracker.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Habit name' },
            completion_time: { type: 'string', description: 'Optional deadline in HH:MM (24-hour, user timezone)' },
            description: { type: 'string', description: 'Optional description' },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_habits',
        description: 'List the current user\'s custom habits with streaks and today\'s completion status.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'complete_habit',
        description: 'Mark one of the current user\'s custom habits complete for today. Use the habit id or exact name from list_habits.',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: 'Habit ID' },
            name: { type: 'string', description: 'Exact habit name if ID is unknown' },
          },
        },
      },
    },
  ];
}

function parseOptionalDate(value: unknown, timezone: string): { ok: boolean; iso?: string | null } {
  if (value === undefined || value === null || value === '') return { ok: true, iso: null };
  if (typeof value !== 'string') return { ok: false };
  if (value.trim().toLowerCase() === 'none') return { ok: true, iso: null };
  const parsed = parseUserDateTime(value, timezone);
  if (!parsed) return { ok: false };
  return { ok: true, iso: parsed.toISOString() };
}

function parseFilterDate(
  value: unknown,
  timezone: string,
  endExclusive: boolean
): { ok: boolean; iso?: string | null } {
  if (value === undefined || value === null || value === '') return { ok: true, iso: null };
  if (typeof value !== 'string') return { ok: false };
  const trimmed = value.trim();
  const dateOnly = trimmed.match(/^(\d{4})[-/](\d{2})[-/](\d{2})$/);
  if (dateOnly) {
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return { ok: false };
    const key = `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
    const boundKey = endExclusive ? addDaysToDateKey(key, 1) : key;
    return { ok: true, iso: zonedDateTimeToUtcForDateKey(boundKey, 0, 0, timezone).toISOString() };
  }
  const parsed = parseUserDateTime(trimmed, timezone);
  if (!parsed) return { ok: false };
  return { ok: true, iso: parsed.toISOString() };
}

export async function executeAiTool(
  name: string,
  args: any,
  context: AiToolContext
): Promise<string> {
  try {
    const db = getDb();
    const userId = context.userId;
    const guildId = context.guildId;

    if (name === 'add_fleeting_note') {
      const content = typeof args?.content === 'string' ? args.content.trim() : '';
      if (!content) return JSON.stringify({ error: 'content is required' });
      const timezone = await getUserTimeZone(userId, guildId || undefined);
      const reminder = parseOptionalDate(args?.reminder, timezone);
      if (!reminder.ok) return JSON.stringify({ error: 'Invalid reminder date/time' });
      const priority = ['low', 'medium', 'high'].includes(args?.priority) ? args.priority : 'medium';
      const nowIso = new Date().toISOString();
      const result = await dbRun(
        db,
        `INSERT INTO fleeting_notes
         (user_id, guild_id, content, priority, status, reminder_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
        [userId, guildId || null, content, priority, reminder.iso ?? null, nowIso, nowIso]
      );
      return JSON.stringify({
        ok: true,
        id: result.lastID,
        content,
        priority,
        reminder: reminder.iso ? formatNoteDateTime(reminder.iso, timezone) : null,
      });
    }

    if (name === 'list_fleeting_notes') {
      const includeCleared = Boolean(args?.include_cleared);
      const timezone = await getUserTimeZone(userId, guildId || undefined);
      const from = parseFilterDate(args?.from, timezone, false);
      const to = parseFilterDate(args?.to, timezone, true);
      if (!from.ok) return JSON.stringify({ error: 'Invalid from date/time' });
      if (!to.ok) return JSON.stringify({ error: 'Invalid to date/time' });
      const filters = ['user_id = ?'];
      const params: any[] = [userId];
      if (!includeCleared) filters.push("status = 'active'");
      if (from.iso) {
        filters.push('datetime(created_at) >= datetime(?)');
        params.push(from.iso);
      }
      if (to.iso) {
        filters.push('datetime(created_at) < datetime(?)');
        params.push(to.iso);
      }
      const rows = await dbAll<any>(
        db,
        `SELECT * FROM fleeting_notes
         WHERE ${filters.join(' AND ')}
         ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END,
                  CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
                  created_at DESC
         LIMIT 50`,
        params
      );
      return JSON.stringify({
        timezone,
        notes: rows.map(row => ({
          id: row.id,
          content: row.content,
          priority: row.priority,
          status: row.status,
          created: row.created_at,
          reminder: row.reminder_at ? formatNoteDateTime(row.reminder_at, timezone) : null,
        })),
      });
    }

    if (name === 'clear_fleeting_notes') {
      const timezone = await getUserTimeZone(userId, guildId || undefined);
      const from = parseFilterDate(args?.from, timezone, false);
      const to = parseFilterDate(args?.to, timezone, true);
      if (!from.ok) return JSON.stringify({ error: 'Invalid from date/time' });
      if (!to.ok) return JSON.stringify({ error: 'Invalid to date/time' });
      const filters = ['user_id = ?', "status = 'active'"];
      const params: any[] = [userId];
      if (from.iso) {
        filters.push('datetime(created_at) >= datetime(?)');
        params.push(from.iso);
      }
      if (to.iso) {
        filters.push('datetime(created_at) < datetime(?)');
        params.push(to.iso);
      }
      const nowIso = new Date().toISOString();
      const result = await dbRun(
        db,
        `UPDATE fleeting_notes
         SET status = 'cleared', reminder_at = NULL, updated_at = ?
         WHERE ${filters.join(' AND ')}`,
        [nowIso, ...params]
      );
      return JSON.stringify({
        ok: true,
        cleared: result.changes,
        from: from.iso ?? null,
        to: to.iso ?? null,
      });
    }

    if (name === 'update_fleeting_note') {
      const id = typeof args?.id === 'number' && Number.isFinite(args.id) ? Math.floor(args.id) : null;
      if (id === null) return JSON.stringify({ error: 'id is required' });
      const note = await dbGet<any>(
        db,
        'SELECT * FROM fleeting_notes WHERE id = ? AND user_id = ?',
        [id, userId]
      );
      if (!note) return JSON.stringify({ error: 'Note not found' });
      const timezone = await getUserTimeZone(userId, guildId || undefined);
      const updates: string[] = [];
      const params: any[] = [];

      if (args?.content !== undefined) {
        const content = typeof args.content === 'string' ? args.content.trim() : '';
        if (!content) return JSON.stringify({ error: 'content cannot be empty' });
        updates.push('content = ?');
        params.push(content);
      }
      if (args?.priority !== undefined) {
        if (!['low', 'medium', 'high'].includes(args.priority)) {
          return JSON.stringify({ error: 'priority must be low, medium, or high' });
        }
        updates.push('priority = ?');
        params.push(args.priority);
      }
      if (args?.reminder !== undefined) {
        const reminder = parseOptionalDate(args.reminder, timezone);
        if (!reminder.ok) return JSON.stringify({ error: 'Invalid reminder date/time' });
        updates.push('reminder_at = ?');
        params.push(reminder.iso ?? null);
      }
      if (updates.length === 0) return JSON.stringify({ error: 'No fields to update' });
      updates.push('updated_at = ?');
      params.push(new Date().toISOString(), id, userId);
      await dbRun(
        db,
        `UPDATE fleeting_notes SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`,
        params
      );
      return JSON.stringify({ ok: true, id });
    }

    if (name === 'get_productivity_insights') {
      const stats = await getUserStatsData(userId, guildId || undefined);
      const round = (value: number) => Math.round(value * 10) / 10;
      const changePercent =
        stats.prev7Minutes > 0
          ? round(((stats.last7Minutes - stats.prev7Minutes) / stats.prev7Minutes) * 100)
          : null;
      const weekdayLabels = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      return JSON.stringify({
        timezone: stats.timezone,
        totals: {
          totalMinutes: stats.totalMinutes,
          sessions: stats.sessionCount,
          activeDays: stats.activeDays,
          avgMinutesPerActiveDay: round(stats.avgMinutesPerActiveDay),
          avgSessionsPerActiveDay: round(stats.avgSessionsPerActiveDay),
          avgSessionsPerDay30: round(stats.avgSessionsPerDay30),
        },
        consistency: {
          completionRate: round(stats.completionRate),
          completionCounts: stats.completionCounts,
          last7Minutes: stats.last7Minutes,
          previous7Minutes: stats.prev7Minutes,
          weekOverWeekChangePercent: changePercent,
        },
        mostProductivePeriod: stats.peakPeriod,
        weekday: weekdayLabels.map((label, index) => ({
          day: label,
          minutes: stats.weekdayTotals[index],
          sessions: stats.weekdayCounts[index],
        })),
        bestDay: stats.bestDay,
        dailySeries: stats.dailySeries,
        topTasks: stats.topTasks,
        breaks: {
          count: stats.breakCount,
          totalMinutes: stats.totalBreakMinutes,
          avgMinutes: round(stats.avgBreakMinutes),
        },
        sessionLength: {
          avgMinutes: round(stats.avgMinutes),
          longestMinutes: stats.longestMinutes,
          shortestMinutes: stats.shortestMinutes,
          stdDevMinutes: round(stats.stdDevMinutes),
        },
        recentSessions: stats.recentSessions.map(session => ({
          start: session.join_time,
          minutes: session.duration_minutes,
          task: session.task_name,
          completionType: session.completion_type,
        })),
        policy: stats.policy,
      });
    }

    if (name === 'get_focus_progress') {
      const stats = await getUserStatsData(userId, guildId || undefined);
      const today = stats.dailySeries[stats.dailySeries.length - 1];
      return JSON.stringify({
        timezone: stats.timezone,
        today: today ? { date: today.dateKey, focusMinutes: today.minutes, sessions: today.sessions } : null,
        last7Minutes: stats.last7Minutes,
        previous7Minutes: stats.prev7Minutes,
        totalSessions: stats.sessionCount,
        completionRate: Math.round(stats.completionRate),
        topTasks: stats.topTasks,
      });
    }

    if (name === 'get_today_calendar_tasks') {
      if (!guildId) return JSON.stringify({ error: 'This tool requires a server context' });
      const timezone = await getUserTimeZone(userId, guildId);
      const { start, end } = getDayBoundsInTimeZone(new Date(), timezone);
      const guildConfig = loadConfig().guilds[guildId];
      const calendars = Object.entries(guildConfig?.googleCalendar ?? {})
        .filter(([, cal]: [string, any]) => cal.userId === userId)
        .map(([, cal]: [string, any]) => cal);
      const tasks: any[] = [];
      for (const cal of calendars) {
        const events = await getCalendarEvents(cal.calendarId, start, end);
        for (const event of events) {
          tasks.push({
            id: event.id,
            name: event.summary,
            start: event.start.toISOString(),
            end: event.end.toISOString(),
          });
        }
      }
      tasks.sort((a, b) => a.start.localeCompare(b.start));
      return JSON.stringify({ timezone, tasks });
    }

    if (name === 'add_habit') {
      if (!guildId) return JSON.stringify({ error: 'This tool requires a server context' });
      if (!(await isHabitSystemEnabled(userId, guildId))) {
        return JSON.stringify({ error: 'Custom habit tracker is disabled for this user' });
      }
      const habitName = typeof args?.name === 'string' ? args.name.trim() : '';
      if (!habitName) return JSON.stringify({ error: 'name is required' });
      let completionTimeMinutes: number | null = null;
      if (typeof args?.completion_time === 'string' && args.completion_time.trim()) {
        completionTimeMinutes = parseHHMMToMinutes(args.completion_time);
        if (completionTimeMinutes === null) {
          return JSON.stringify({ error: 'completion_time must be HH:MM in 24-hour format' });
        }
      }
      const description = typeof args?.description === 'string' ? args.description.trim() : null;
      const id = await addHabit({
        userId,
        guildId,
        name: habitName,
        description,
        completionTimeMinutes,
      });
      return JSON.stringify({
        ok: true,
        id,
        name: habitName,
        completionTime: completionTimeMinutes !== null ? formatMinutesAsHHMM(completionTimeMinutes) : null,
      });
    }

    if (name === 'list_habits') {
      if (!guildId) return JSON.stringify({ error: 'This tool requires a server context' });
      const timezone = await getUserTimeZone(userId, guildId);
      const todayKey = getDayBoundsInTimeZone(new Date(), timezone).dateKey;
      const habits = await getActiveHabits(userId, guildId);
      const result = [];
      for (const habit of habits) {
        const completion = await getTodayCompletion(habit.id, todayKey);
        result.push({
          id: habit.id,
          name: habit.name,
          description: habit.description,
          completionTime:
            habit.completion_time_minutes !== null && habit.completion_time_minutes !== undefined
              ? formatMinutesAsHHMM(Number(habit.completion_time_minutes))
              : null,
          streak: habit.current_streak,
          consecutiveMisses: habit.consecutive_misses,
          completedToday: Boolean(completion),
          completedOnTime:
            completion && completion.on_time !== null && completion.on_time !== undefined
              ? Number(completion.on_time) === 1
              : null,
        });
      }
      return JSON.stringify({ timezone, enabled: await isHabitSystemEnabled(userId, guildId), habits: result });
    }

    if (name === 'complete_habit') {
      if (!guildId) return JSON.stringify({ error: 'This tool requires a server context' });
      let habit: any = null;
      if (typeof args?.id === 'number' && Number.isFinite(args.id)) {
        habit = await dbGet<any>(
          db,
          'SELECT * FROM habit_definitions WHERE id = ? AND user_id = ? AND guild_id = ? AND active = 1',
          [Math.floor(args.id), userId, guildId]
        );
      } else if (typeof args?.name === 'string' && args.name.trim()) {
        habit = await dbGet<any>(
          db,
          'SELECT * FROM habit_definitions WHERE user_id = ? AND guild_id = ? AND active = 1 AND lower(name) = lower(?) LIMIT 1',
          [userId, guildId, args.name.trim()]
        );
      }
      if (!habit) return JSON.stringify({ error: 'Habit not found' });
      const result = await completeHabit({
        userId,
        guildId,
        habitId: habit.id,
        attachment: null,
      });
      return JSON.stringify(result);
    }

    return JSON.stringify({ error: `Unknown tool: ${name}` });
  } catch (error: any) {
    console.error(`AI tool ${name} failed:`, error);
    return JSON.stringify({ error: error?.message || 'Tool failed' });
  }
}
