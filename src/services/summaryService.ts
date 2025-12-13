import { Client, EmbedBuilder, TextChannel } from 'discord.js';
import { getDb } from '../database/db';
import { loadConfig } from '../utils/timeUtils';

/**
 * Start daily summary scheduler - checks every minute
 */
export function startDailySummaryScheduler(client: Client): void {
  // Check every minute
  setInterval(async () => {
    await checkAndSendSummaries(client);
  }, 60 * 1000);

  console.log('📊 Daily summary scheduler started');
}

/**
 * Check if any users need summaries sent at this time
 */
async function checkAndSendSummaries(client: Client): Promise<void> {
  const db = getDb();

  try {
    // Get all users with summary configs
    const users: any[] = await new Promise((resolve, reject) => {
      db.all(
        'SELECT * FROM user_settings WHERE daily_summary_time IS NOT NULL',
        [],
        (err, rows) => {
          if (err) reject(err);
          else resolve(rows || []);
        }
      );
    });

    for (const user of users) {
      try {
        // Get current time in user's timezone
        const now = new Date();
        const userTime = now.toLocaleString('en-US', {
          timeZone: user.timezone,
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });

        // Check if it matches their configured time
        if (userTime === user.daily_summary_time) {
          await sendDailySummary(client, user);
        }
      } catch (error) {
        console.error(`Error checking summary time for user ${user.user_id}:`, error);
      }
    }
  } catch (error) {
    console.error('Error in daily summary scheduler:', error);
  }
}

/**
 * Generate and send daily summary for a user
 */
async function sendDailySummary(client: Client, userSettings: any): Promise<void> {
  try {
    const db = getDb();
    const userId = userSettings.user_id;
    const guildId = userSettings.guild_id;

    // Get today's date range in user's timezone
    const now = new Date();
    const userDate = new Date(now.toLocaleString('en-US', { timeZone: userSettings.timezone }));
    const startOfDay = new Date(userDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(userDate);
    endOfDay.setHours(23, 59, 59, 999);

    // Get all sessions from today
    const sessions: any[] = await new Promise((resolve, reject) => {
      db.all(
        `SELECT * FROM sessions 
         WHERE user_id = ? 
         AND datetime(join_time) >= datetime(?)
         AND datetime(join_time) <= datetime(?)
         ORDER BY join_time ASC`,
        [userId, startOfDay.toISOString(), endOfDay.toISOString()],
        (err, rows) => {
          if (err) reject(err);
          else resolve(rows || []);
        }
      );
    });

    // Get all breaks from today
    const breaks: any[] = await new Promise((resolve, reject) => {
      db.all(
        `SELECT * FROM breaks 
         WHERE user_id = ? 
         AND datetime(start_time) >= datetime(?)
         AND datetime(start_time) <= datetime(?)`,
        [userId, startOfDay.toISOString(), endOfDay.toISOString()],
        (err, rows) => {
          if (err) reject(err);
          else resolve(rows || []);
        }
      );
    });

    // Calculate statistics
    const completedTasks = sessions.filter(s => s.completion_type === 'finished');
    const unfinishedTasks = sessions.filter(s => s.completion_type === 'stopped');
    const timedOutSessions = sessions.filter(s => s.completion_type === 'timeout');
    const totalFocusMinutes = sessions.reduce((sum, s) => sum + (s.duration_minutes || 0), 0);
    const totalBreakMinutes = breaks.reduce((sum, b) => sum + (b.break_duration_minutes || 0), 0);

    // Get calendar tasks for today to identify missed/late tasks
    const config = loadConfig();
    const guildConfig = config.guilds[guildId];
    let allCalendarEvents: any[] = [];
    let completedOnTime: any[] = [];
    let completedLate: any[] = [];
    let unfinishedOnTime: any[] = [];
    let unfinishedLate: any[] = [];
    let missedTasks: any[] = [];

    if (guildConfig?.googleCalendar) {
      const userCalendars = Object.entries(guildConfig.googleCalendar)
        .filter(([label, cal]: [string, any]) => cal.userId === userId)
        .map(([label, cal]: [string, any]) => ({ ...cal, label }));

      for (const userCal of userCalendars) {
        try {
          const { getCalendarClient } = require('./googleAuth');
          const calendar = await getCalendarClient();

          const response = await calendar.events.list({
            calendarId: userCal.calendarId,
            timeMin: startOfDay.toISOString(),
            timeMax: endOfDay.toISOString(),
            singleEvents: true,
            orderBy: 'startTime',
          });

          if (response.data.items) {
            allCalendarEvents.push(...response.data.items.map((e: any) => ({
              id: e.id,
              summary: e.summary || 'Untitled',
              start: e.start?.dateTime || e.start?.date,
            })));
          }
        } catch (error) {
          console.error(`Error fetching calendar events:`, error);
        }
      }

      // Categorize all sessions and tasks
      const workedOnTaskIds = new Set(sessions.map(s => s.task_id).filter(Boolean));

      for (const event of allCalendarEvents) {
        const eventTime = new Date(event.start);
        // Only consider past events
        if (eventTime >= now) continue;

        // Find all sessions for this task
        const taskSessions = sessions.filter(s => s.task_id === event.id);

        if (taskSessions.length === 0) {
          // Never worked on this task
          missedTasks.push(event);
        } else {
          // Combine all sessions for this task
          const totalDuration = taskSessions.reduce((sum, s) => sum + (s.duration_minutes || 0), 0);
          const anyCompleted = taskSessions.some(s => s.completion_type === 'finished');
          const firstJoinTime = new Date(Math.min(...taskSessions.map(s => new Date(s.join_time).getTime())));
          const isLate = firstJoinTime > eventTime;
          
          const taskInfo = {
            summary: event.summary.length > 20 ? event.summary.substring(0, 17) + '...' : event.summary,
            duration: totalDuration,
            isLate: isLate,
          };

          if (anyCompleted && isLate) {
            completedLate.push(taskInfo);
          } else if (anyCompleted && !isLate) {
            completedOnTime.push(taskInfo);
          } else if (!anyCompleted && isLate) {
            unfinishedLate.push(taskInfo);
          } else if (!anyCompleted && !isLate) {
            unfinishedOnTime.push(taskInfo);
          }
        }
      }
    }

    // Build embed
    const hours = Math.floor(totalFocusMinutes / 60);
    const minutes = totalFocusMinutes % 60;
    const focusTimeStr = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
    const breakHours = Math.floor(totalBreakMinutes / 60);
    const breakMins = totalBreakMinutes % 60;
    const breakTimeStr = breakHours > 0 ? `${breakHours}h ${breakMins}m` : `${breakMins}m`;

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('📊 Daily Focus Summary')
      .setDescription(`Here's your productivity summary for ${userDate.toLocaleDateString()}`)
      .addFields(
        { name: '⏱️ Total Focus Time', value: focusTimeStr, inline: true },
        { name: '☕ Total Break Time', value: breakTimeStr, inline: true },
        { name: '📈 Sessions', value: sessions.length.toString(), inline: true }
      )
      .setTimestamp();

    // Completed on time
    if (completedOnTime.length > 0) {
      const taskList = completedOnTime
        .slice(0, 5)
        .map(t => `✅ ${t.summary} (${t.duration}m)`)
        .join('\n');
      embed.addFields({ name: `Completed On Time (${completedOnTime.length})`, value: taskList, inline: false });
    }

    // Completed late
    if (completedLate.length > 0) {
      const taskList = completedLate
        .slice(0, 5)
        .map(t => `✅ ${t.summary} (${t.duration}m) ⚠️`)
        .join('\n');
      embed.addFields({ name: `Completed Late (${completedLate.length})`, value: taskList, inline: false });
    }

    // Unfinished on time
    if (unfinishedOnTime.length > 0) {
      const taskList = unfinishedOnTime
        .slice(0, 5)
        .map(t => `⏹️ ${t.summary} (${t.duration}m)`)
        .join('\n');
      embed.addFields({ name: `Started but Unfinished (${unfinishedOnTime.length})`, value: taskList, inline: false });
    }

    // Unfinished late
    if (unfinishedLate.length > 0) {
      const taskList = unfinishedLate
        .slice(0, 5)
        .map(t => `⏹️ ${t.summary} (${t.duration}m) ⚠️`)
        .join('\n');
      embed.addFields({ name: `Started Late & Unfinished (${unfinishedLate.length})`, value: taskList, inline: false });
    }

    // Missed tasks (never joined)
    if (missedTasks.length > 0) {
      const taskList = missedTasks
        .slice(0, 5)
        .map(t => `❌ ${t.summary}`)
        .join('\n');
      embed.addFields({ name: `Completely Missed (${missedTasks.length})`, value: taskList + (missedTasks.length > 5 ? '\n...' : ''), inline: false });
    }

    if (sessions.length === 0) {
      embed.setDescription('No focus sessions recorded today. Start one tomorrow!');
    }

    // Send to configured channel
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;

    const channel = guild.channels.cache.get(userSettings.daily_summary_channel_id) as TextChannel;
    if (!channel) return;

    await channel.send({
      content: `<@${userId}>`,
      embeds: [embed],
    });

    console.log(`📊 Sent daily summary to ${userId}`);
  } catch (error) {
    console.error('Error sending daily summary:', error);
  }
}
