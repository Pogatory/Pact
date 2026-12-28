import { loadConfig } from './config';
import { getDayBoundsInTimeZone, getUserTimeZone } from './timezone';

/**
 * Find current or upcoming task for a user from their calendars
 * Returns task within current time or next task within 15 minutes
 */
export async function findCurrentOrUpcomingTask(guildId: string, userId: string): Promise<any | null> {
  try {
    const config = loadConfig();
    const guildConfig = config.guilds[guildId];

    if (!guildConfig?.googleCalendar) {
      return null;
    }

    const userCalendars = Object.entries(guildConfig.googleCalendar)
      .filter(([, cal]: [string, any]) => cal.userId === userId)
      .map(([label, cal]: [string, any]) => ({ ...cal, label }));

    if (userCalendars.length === 0) {
      return null;
    }

    const now = new Date();
    const fifteenMinutesLater = new Date(now.getTime() + 15 * 60 * 1000);
    const timezone = await getUserTimeZone(userId, guildId);
    const { end: endOfDay } = getDayBoundsInTimeZone(now, timezone);

    let closestTask: any = null;
    let closestTimeDiff = Infinity;

    const { getCalendarClient } = require('../services/googleAuth');
    const calendar = await getCalendarClient();

    for (const userCal of userCalendars) {
      try {
        const response = await calendar.events.list({
          calendarId: userCal.calendarId,
          timeMin: now.toISOString(),
          timeMax: endOfDay.toISOString(),
          singleEvents: true,
          orderBy: 'startTime',
          maxResults: 10,
        });

        if (response.data.items) {
          for (const event of response.data.items) {
            // Skip all-day events
            if (!event.start?.dateTime || !event.end?.dateTime) continue;

            const eventStart = new Date(event.start.dateTime);
            const eventEnd = new Date(event.end.dateTime);

            // Check if event is currently happening
            if (now >= eventStart && now <= eventEnd) {
              return {
                id: event.id,
                name: event.summary || 'Untitled',
                startTime: eventStart.toISOString(),
                calendarLabel: userCal.label,
              };
            }

            // Check if event is within next 15 minutes
            if (eventStart > now && eventStart <= fifteenMinutesLater) {
              const timeDiff = eventStart.getTime() - now.getTime();
              if (timeDiff < closestTimeDiff) {
                closestTimeDiff = timeDiff;
                closestTask = {
                  id: event.id,
                  name: event.summary || 'Untitled',
                  startTime: eventStart.toISOString(),
                  calendarLabel: userCal.label,
                };
              }
            }
          }
        }
      } catch (error) {
        console.error(`Error fetching events from ${userCal.label}:`, error);
      }
    }

    return closestTask;
  } catch (error) {
    console.error('Error finding current/upcoming task:', error);
    return null;
  }
}
