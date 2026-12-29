import { loadConfig } from './config';
import { getDb } from '../database/db';
import { dbAll } from '../database/helpers';
import { getDayBoundsInTimeZone, getUserTimeZone } from './timezone';

interface CalendarTask {
  id: string;
  name: string;
  startTime: string;
  calendarLabel: string;
  fromUnfinished?: boolean;
}

async function getUserCalendars(guildId: string, userId: string): Promise<Array<{ calendarId: string; label: string }>> {
  const guildConfig = loadConfig().guilds[guildId];
  if (!guildConfig?.googleCalendar) return [];

  return Object.entries(guildConfig.googleCalendar)
    .filter(([, cal]: [string, any]) => cal.userId === userId)
    .map(([label, cal]: [string, any]) => ({ calendarId: cal.calendarId, label }));
}

/**
 * Find the best task to link to a newly started focus session.
 *
 * Priority:
 *   1. A calendar event currently happening
 *   2. The next calendar event starting within 15 minutes
 *   3. The most recent unfinished calendar task from earlier today
 *      (this is auto-linked as a late task)
 */
export async function findTaskForNewSession(
  guildId: string,
  userId: string
): Promise<CalendarTask | null> {
  try {
    const userCalendars = await getUserCalendars(guildId, userId);
    if (userCalendars.length === 0) return null;

    const now = new Date();
    const fifteenMinutesLater = new Date(now.getTime() + 15 * 60 * 1000);
    const timezone = await getUserTimeZone(userId, guildId);
    const { start: startOfDay, end: endOfDay } = getDayBoundsInTimeZone(now, timezone);

    const { getCalendarClient } = require('../services/googleAuth');
    const calendar = await getCalendarClient();

    const eventsById = new Map<string, { id: string; name: string; start: Date; end: Date; calendarLabel: string }>();

    for (const userCal of userCalendars) {
      try {
        const response = await calendar.events.list({
          calendarId: userCal.calendarId,
          timeMin: startOfDay.toISOString(),
          timeMax: endOfDay.toISOString(),
          singleEvents: true,
          orderBy: 'startTime',
          maxResults: 50,
        });

        for (const event of response.data.items || []) {
          // Skip all-day events
          if (!event.id || !event.start?.dateTime || !event.end?.dateTime) continue;
          if (eventsById.has(event.id)) continue;

          eventsById.set(event.id, {
            id: event.id,
            name: event.summary || 'Untitled',
            start: new Date(event.start.dateTime),
            end: new Date(event.end.dateTime),
            calendarLabel: userCal.label,
          });
        }
      } catch (error) {
        console.error(`Error fetching events from ${userCal.label}:`, error);
      }
    }

    const events = Array.from(eventsById.values());

    // 1. Currently happening task (prefer the most recently started one)
    const currentEvents = events
      .filter(event => now >= event.start && now <= event.end)
      .sort((a, b) => b.start.getTime() - a.start.getTime());
    if (currentEvents.length > 0) {
      const event = currentEvents[0];
      return {
        id: event.id,
        name: event.name,
        startTime: event.start.toISOString(),
        calendarLabel: event.calendarLabel,
      };
    }

    // 2. Upcoming task within 15 minutes
    const upcoming = events
      .filter(event => event.start > now && event.start <= fifteenMinutesLater)
      .sort((a, b) => a.start.getTime() - b.start.getTime());
    if (upcoming.length > 0) {
      const event = upcoming[0];
      return {
        id: event.id,
        name: event.name,
        startTime: event.start.toISOString(),
        calendarLabel: event.calendarLabel,
      };
    }

    // 3. Fallback: most recent unfinished task from earlier today.
    const finishedRows = await dbAll<{ task_id: string }>(
      getDb(),
      `SELECT DISTINCT task_id FROM sessions
       WHERE user_id = ? AND task_id IS NOT NULL AND completion_type = 'finished'`,
      [userId]
    );
    const finishedIds = new Set(finishedRows.map(row => row.task_id));

    const unfinishedEvents = events
      .filter(event => event.start <= now && !finishedIds.has(event.id))
      .sort((a, b) => b.start.getTime() - a.start.getTime());

    if (unfinishedEvents.length > 0) {
      const event = unfinishedEvents[0];
      console.log(`🔗 Auto-linking unfinished task for ${userId}: ${event.name}`);
      return {
        id: event.id,
        name: event.name,
        startTime: event.start.toISOString(),
        calendarLabel: event.calendarLabel,
        fromUnfinished: true,
      };
    }

    return null;
  } catch (error) {
    console.error('Error finding task for new session:', error);
    return null;
  }
}
