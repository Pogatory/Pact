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
    const totalFocusMinutes = sessions.reduce((sum, s) => sum + (s.duration_minutes || 0), 0);
    const totalBreakMinutes = breaks.reduce((sum, b) => sum + (b.break_duration_minutes || 0), 0);

    // Get calendar tasks for today to identify missed/late tasks
    const config = loadConfig();
    const guildConfig = config.guilds[guildId];
    let allCalendarEvents: any[] = [];
    let completedTasks: any[] = [];
    let unfinishedTasks: any[] = [];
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

      // Categorize all sessions and tasks, grouping by task title
      const workedOnTaskIds = new Set(sessions.map(s => s.task_id).filter(Boolean));
      const tasksByTitle = new Map<string, any[]>();

      // Group events by title
      for (const event of allCalendarEvents) {
        if (!tasksByTitle.has(event.summary)) {
          tasksByTitle.set(event.summary, []);
        }
        tasksByTitle.get(event.summary)!.push(event);
      }

      // Process each task group
      for (const [title, events] of tasksByTitle.entries()) {
        const eventTime = new Date(events[0].start);
        // Only consider past events
        if (eventTime >= now) continue;

        // Find all sessions for any event in this group
        const taskSessions = sessions.filter(s => 
          events.some(e => e.id === s.task_id)
        );

        if (taskSessions.length === 0) {
          // Never worked on this task
          missedTasks.push({ summary: title, start: events[0].start });
        } else {
          // Combine all sessions for this task group
          const totalDuration = taskSessions.reduce((sum, s) => sum + (s.duration_minutes || 0), 0);
          const anyCompleted = taskSessions.some(s => s.completion_type === 'finished');
          const firstJoinTime = new Date(Math.min(...taskSessions.map(s => new Date(s.join_time).getTime())));
          
          // Consider late if joined more than 5 minutes after scheduled time
          const isLate = firstJoinTime.getTime() - eventTime.getTime() > 5 * 60 * 1000;
          
          const taskInfo = {
            summary: title.length > 20 ? title.substring(0, 17) + '...' : title,
            duration: totalDuration,
            isLate: isLate,
          };

          if (anyCompleted) {
            completedTasks.push(taskInfo);
          } else {
            unfinishedTasks.push(taskInfo);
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

    // Completed tasks
    if (completedTasks.length > 0) {
      const taskList = completedTasks
        .slice(0, 5)
        .map(
          (t) =>
            `✅ ${t.summary} (${t.duration}m${t.isLate ? ", Late ⚠️" : ""})`
        )
        .join("\n");
      embed.addFields({ name: `Completed Tasks (${completedTasks.length})`, value: taskList, inline: false });
    }

    // Unfinished tasks
    if (unfinishedTasks.length > 0) {
      const taskList = unfinishedTasks
        .slice(0, 5)
        .map(t => `⏹️ ${t.summary} (${t.duration}m${t.isLate ? ", Late ⚠️" : ""})`)
        .join("\n");
      embed.addFields({ name: `Unfinished Tasks (${unfinishedTasks.length})`, value: taskList, inline: false });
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

    // Get calendar changes for today
    const calendarChanges: any[] = await new Promise((resolve, reject) => {
      db.all(
        `SELECT change_group_id, event_title, change_type, old_value, new_value, detected_at, justification
         FROM calendar_changes
         WHERE user_id = ? 
         AND datetime(detected_at) >= datetime(?)
         AND datetime(detected_at) <= datetime(?)
         ORDER BY detected_at ASC`,
        [userId, startOfDay.toISOString(), endOfDay.toISOString()],
        (err, rows) => {
          if (err) reject(err);
          else resolve(rows || []);
        }
      );
    });

    // Add calendar changes section if there are any
    if (calendarChanges.length > 0) {
      const changeGroups = new Map<string, any[]>();
      
      // Group changes by change_group_id
      for (const change of calendarChanges) {
        const groupId = change.change_group_id;
        if (!changeGroups.has(groupId)) {
          changeGroups.set(groupId, []);
        }
        changeGroups.get(groupId)!.push(change);
      }

      const changesList: string[] = [];
      for (const [groupId, changes] of changeGroups.entries()) {
        const time = new Date(changes[0].detected_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
        const justification = changes[0].justification;
        
        // Build individual change descriptions with more clarity
        const changeDescriptions = changes.map(c => {
          switch (c.change_type) {
            case 'created': 
              return `• **Added:** "${c.event_title}"`;
            case 'deleted': 
              return `• **Removed:** "${c.event_title}"`;
            case 'title_changed': 
              return `• **Renamed:** "${c.old_value}" → "${c.new_value}"`;
            case 'time_changed':
              const oldT = new Date(c.old_value).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
              const newT = new Date(c.new_value).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
              return `• **Rescheduled:** "${c.event_title}" from ${oldT} to ${newT}`;
            default: 
              return `• **Modified:** "${c.event_title}"`;
          }
        }).join('\n');

        let entry = `**⏰ ${time}**\n${changeDescriptions}`;
        if (justification) {
          entry += `\n> 💬 *${justification}*`;
        } else {
          entry += `\n> ⚠️ *No justification provided*`;
        }
        
        changesList.push(entry);
      }

      const changesText = changesList.slice(0, 3).join('\n\n');
      embed.addFields({
        name: `📅 Calendar Changes Today (${changeGroups.size} change group${changeGroups.size > 1 ? 's' : ''})`,
        value: changesText + (changeGroups.size > 3 ? `\n\n_...and ${changeGroups.size - 3} more change group(s)_` : ''),
        inline: false,
      });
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
