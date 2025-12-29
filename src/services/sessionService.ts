import {
  Client,
  TextChannel,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Message,
} from 'discord.js';
import { getDb } from '../database/db';
import { Config } from '../types';
import fs from 'fs';
import path from 'path';

const sessionTimeouts = new Map<string, { ping?: NodeJS.Timeout; final?: NodeJS.Timeout }>();
const sessionMessages = new Map<string, string>(); // userId -> messageId
const breakTimeouts = new Map<string, { reminder?: NodeJS.Timeout; timeout?: NodeJS.Timeout }>(); // userId -> break timers
const twoHourBreakReminders = new Map<string, NodeJS.Timeout>(); // userId -> reminder timeout
let cachedClient: Client | null = null; // Store client reference for use in cancelBreakTimeout

function loadConfig(): Config {
  const configPath = path.join(__dirname, '..', '..', 'config.json');
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (error) {
    console.error('Error loading config.json:', error);
    return { reminderDelayMinutes: 3, guilds: {} };
  }
}

/**
 * Post session start embed to log channel
 */
export async function logSessionStart(
  client: Client,
  guildId: string,
  userId: string,
  userName: string,
  sessionId: number
): Promise<void> {
  try {
    const config = loadConfig();
    const guildConfig = config.guilds[guildId];
    
    if (!guildConfig?.logChannelId) return;

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;

    const logChannel = guild.channels.cache.get(guildConfig.logChannelId) as TextChannel;
    if (!logChannel || !logChannel.isTextBased()) return;

    // Get session data including task info
    const db = getDb();
    const session: any = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM sessions WHERE id = ?', [sessionId], (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setAuthor({ name: `${userName} started a focus session`, iconURL: `https://cdn.discordapp.com/avatars/${userId}/avatar.png` })
      .setDescription(`<@${userId}> joined the focus channel`)
      .addFields(
        { name: '⏱️ Started', value: `<t:${Math.floor(Date.now() / 1000)}:R>`, inline: true },
        { name: '📊 Session ID', value: `#${sessionId}`, inline: true },
        { name: '☕ Break Status', value: 'Not on break', inline: true }
      )
      .setTimestamp()
      .setFooter({ text: 'Use the buttons below when you finish or need a break' });

    // Add task field if linked
    if (session?.task_name) {
      const taskTime = session.task_start_time ? new Date(session.task_start_time).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '';
      embed.addFields({
        name: '📋 Current Task',
        value: `${session.task_name}${taskTime ? ` (${taskTime})` : ''}`,
        inline: false
      });
    }

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`session_finish_${sessionId}`)
        .setLabel('Finished')
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`session_break_${sessionId}`)
        .setLabel('Break')
        .setEmoji('☕')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`session_stop_${sessionId}`)
        .setLabel('Stop (Unfinished)')
        .setEmoji('⏹️')
        .setStyle(ButtonStyle.Secondary)
    );

    const message = await logChannel.send({ content: `<@${userId}>`, embeds: [embed], components: [row] });
    
    // Store message ID for later updates
    sessionMessages.set(userId, message.id);
    
    // Update database with message ID
    db.run('UPDATE sessions SET log_message_id = ? WHERE id = ?', [message.id, sessionId]);
    
    // Schedule 2-hour break reminder
    schedule2HourBreakReminder(client, guildId, userId, db);
    
    console.log(`📋 Logged session start for ${userName} (ID: ${sessionId})`);
  } catch (error) {
    console.error('Error logging session start:', error);
  }
}

/**
 * Schedule a reminder for 2 hours since last break
 */
async function schedule2HourBreakReminder(
  client: Client,
  guildId: string,
  userId: string,
  db: any
): Promise<void> {
  try {
    // Clear existing reminder if any
    if (twoHourBreakReminders.has(userId)) {
      clearTimeout(twoHourBreakReminders.get(userId)!);
      twoHourBreakReminders.delete(userId);
    }

    // Get the last break or session start time
    const lastBreak: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT end_time FROM breaks WHERE user_id = ? AND end_time IS NOT NULL ORDER BY end_time DESC LIMIT 1',
        [userId],
        (err: Error, row: any) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    const session: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT join_time FROM sessions WHERE user_id = ? AND leave_time IS NULL ORDER BY join_time DESC LIMIT 1',
        [userId],
        (err: Error, row: any) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    if (!session) return; // No active session

    // Calculate when to send reminder (2 hours after last break or session start)
    const referenceTime = lastBreak?.end_time 
      ? new Date(lastBreak.end_time)
      : new Date(session.join_time);
    
    const twoHoursLater = new Date(referenceTime.getTime() + 2 * 60 * 60 * 1000);
    const now = new Date();
    const timeUntilReminder = twoHoursLater.getTime() - now.getTime();

    // Only schedule if reminder is in the future
    if (timeUntilReminder > 0) {
      const timeout = setTimeout(async () => {
        try {
          // Check if user still has active session and no recent break
          const stillActive: any = await new Promise((resolve, reject) => {
            db.get(
              'SELECT * FROM sessions WHERE user_id = ? AND leave_time IS NULL',
              [userId],
              (err: Error, row: any) => {
                if (err) reject(err);
                else resolve(row);
              }
            );
          });

          if (!stillActive) return; // Session ended

          // Check if they took a break in the meantime
          const recentBreak: any = await new Promise((resolve, reject) => {
            db.get(
              'SELECT end_time FROM breaks WHERE user_id = ? AND end_time > ? ORDER BY end_time DESC LIMIT 1',
              [userId, referenceTime.toISOString()],
              (err: Error, row: any) => {
                if (err) reject(err);
                else resolve(row);
              }
            );
          });

          if (recentBreak) return; // They took a break already

          // Send reminder
          const config = loadConfig();
          const guildConfig = config.guilds[guildId];
          
          if (!guildConfig?.logChannelId) return;

          const guild = client.guilds.cache.get(guildId);
          if (!guild) return;

          const logChannel = guild.channels.cache.get(guildConfig.logChannelId) as TextChannel;
          if (!logChannel) return;

          await logChannel.send(
            `☕ <@${userId}> You've been focusing for 2 hours! Consider taking a break to maintain your productivity. 🌟`
          );
          
          twoHourBreakReminders.delete(userId);
        } catch (error) {
          console.error('Error in 2-hour break reminder:', error);
        }
      }, timeUntilReminder);

      twoHourBreakReminders.set(userId, timeout);
      console.log(`⏰ Scheduled 2-hour break reminder for user ${userId} in ${Math.floor(timeUntilReminder / 1000 / 60)} minutes`);
    }
  } catch (error) {
    console.error('Error scheduling 2-hour break reminder:', error);
  }
}

/**
 * Check if all today's tasks are completed and send completion message
 */
async function checkAllTasksCompleted(
  client: Client,
  guildId: string,
  userId: string
): Promise<void> {
  try {
    const config = loadConfig();
    const guildConfig = config.guilds[guildId];
    
    if (!guildConfig?.googleCalendar) return;

    // Get user's personal channel
    const db = getDb();
    const userSettings: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT personal_channel_id FROM user_settings WHERE user_id = ? AND guild_id = ?',
        [userId, guildId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    if (!userSettings?.personal_channel_id) {
      console.log(`No personal channel set for user ${userId}`);
      return;
    }

    // Get user's calendars
    const userCalendars = Object.entries(guildConfig.googleCalendar)
      .filter(([label, cal]: [string, any]) => cal.userId === userId)
      .map(([label, cal]: [string, any]) => ({ ...cal, label }));

    if (userCalendars.length === 0) return;

    // Fetch all today's events from user's calendars
    const { getCalendarClient } = require('./googleAuth');
    const calendar = await getCalendarClient();
    
    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(now);
    endOfDay.setHours(23, 59, 59, 999);

    let allEvents: any[] = [];
    
    for (const userCal of userCalendars) {
      try {
        const response = await calendar.events.list({
          calendarId: userCal.calendarId,
          timeMin: startOfDay.toISOString(),
          timeMax: endOfDay.toISOString(),
          singleEvents: true,
          orderBy: 'startTime',
        });

        if (response.data.items) {
          allEvents = allEvents.concat(
            response.data.items
              .filter((event: any) => event.start?.dateTime && event.end?.dateTime)
              .map((event: any) => ({
                id: event.id,
                summary: event.summary || 'Untitled',
                start: new Date(event.start!.dateTime!),
                end: new Date(event.end!.dateTime!),
              }))
          );
        }
      } catch (error) {
        console.error(`Error fetching events from ${userCal.label}:`, error);
      }
    }

    if (allEvents.length === 0) return; // No tasks to check

    // Get today's sessions with completion status
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStr = today.toISOString();

    const completedTaskIds: string[] = await new Promise((resolve, reject) => {
      db.all(
        `SELECT DISTINCT task_id FROM sessions 
         WHERE user_id = ? 
         AND task_id IS NOT NULL 
         AND completion_type = 'finished'
         AND join_time >= ?`,
        [userId, todayStr],
        (err, rows: any[]) => {
          if (err) reject(err);
          else resolve(rows.map(r => r.task_id));
        }
      );
    });

    // Check if all tasks are completed
    const allTasksCompleted = allEvents.every(event => completedTaskIds.includes(event.id));

    if (!allTasksCompleted) {
      console.log(`User ${userId} still has uncompleted tasks`);
      return;
    }

    // All tasks completed! Send message to personal channel
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;

    const personalChannel = guild.channels.cache.get(userSettings.personal_channel_id) as TextChannel;
    if (!personalChannel || !personalChannel.isTextBased()) return;

    // Check current time to determine message
    const currentHour = now.getHours();
    let message: string;

    if (currentHour < 17) { // Before 5 PM
      message = `🎉 <@${userId}> Congratulations! You've completed all your tasks for today. You're free for the rest of the day! 🌟`;
    } else { // 5 PM or later
      message = `✅ <@${userId}> Great job! You've completed all your tasks for today. 👏`;
    }

    await personalChannel.send(message);
    console.log(`📣 Sent all-tasks-completed message to ${userId} (${currentHour < 17 ? 'before' : 'after'} 5pm)`);

  } catch (error) {
    console.error('Error checking all tasks completed:', error);
  }
}

/**
 * Handle session completion and update embed
 */
export async function completeSession(
  client: Client,
  guildId: string,
  userId: string,
  userName: string,
  completionType: 'finished' | 'stopped' | 'break' | 'timeout',
  imageUrl?: string
): Promise<void> {
  try {
    const config = loadConfig();
    const guildConfig = config.guilds[guildId];
    
    if (!guildConfig?.logChannelId) return;

    const db = getDb();
    
    // Get the active session
    const session: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT * FROM sessions WHERE user_id = ? AND leave_time IS NULL ORDER BY join_time DESC LIMIT 1',
        [userId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    if (!session) {
      console.log(`No active session found for ${userName}`);
      return;
    }

    // Update session with completion info
    const now = new Date().toISOString();
    const duration = Math.floor((new Date().getTime() - new Date(session.join_time).getTime()) / (1000 * 60));
    
    await new Promise((resolve, reject) => {
      db.run(
        `UPDATE sessions 
         SET leave_time = ?, 
             duration_minutes = ?, 
             completed = ?,
             completion_type = ?,
             completion_image_url = ?
         WHERE id = ?`,
        [now, duration, completionType === 'finished' ? 1 : 0, completionType, imageUrl || null, session.id],
        (err) => {
          if (err) reject(err);
          else resolve(null);
        }
      );
    });

    // Clear any pending timeouts
    const timeoutKey = `${guildId}-${userId}`;
    if (sessionTimeouts.has(timeoutKey)) {
      const timeouts = sessionTimeouts.get(timeoutKey)!;
      if (timeouts.ping) clearTimeout(timeouts.ping);
      if (timeouts.final) clearTimeout(timeouts.final);
      sessionTimeouts.delete(timeoutKey);
    }

    // Update the session embed
    await updateSessionEmbed(client, guildId, session, duration, completionType, imageUrl);
    
    // Check if all tasks are completed after marking as finished
    if (completionType === 'finished') {
      await checkAllTasksCompleted(client, guildId, userId);
    }
    
  } catch (error) {
    console.error('Error completing session:', error);
  }
}

/**
 * Post session summary embed
 */
async function postSessionSummary(
  client: Client,
  guildId: string,
  session: any,
  duration: number,
  completionType: string,
  imageUrl?: string
): Promise<void> {
  try {
    const config = loadConfig();
    const guildConfig = config.guilds[guildId];
    
    if (!guildConfig?.logChannelId) return;

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;

    const logChannel = guild.channels.cache.get(guildConfig.logChannelId) as TextChannel;
    if (!logChannel) return;

    const hours = Math.floor(duration / 60);
    const minutes = duration % 60;
    const durationText = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;

    let color: number;
    let statusEmoji: string;
    let statusText: string;

    switch (completionType) {
      case 'finished':
        color = 0x57f287;
        statusEmoji = '✅';
        statusText = 'Task Completed';
        break;
      case 'stopped':
        color = 0xfee75c;
        statusEmoji = '⏹️';
        statusText = 'Stopped (Unfinished)';
        break;
      case 'break':
        color = 0x5865f2;
        statusEmoji = '☕';
        statusText = 'Break Time';
        break;
      case 'timeout':
        color = 0xed4245;
        statusEmoji = '⚠️';
        statusText = 'Session Timeout';
        break;
      default:
        color = 0x747f8d;
        statusEmoji = '❓';
        statusText = 'Unknown';
    }

    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(`${statusEmoji} ${statusText}`)
      .setDescription(`Focus session summary for <@${session.user_id}>`)
      .addFields(
        { name: '⏱️ Duration', value: durationText, inline: true },
        { name: '📊 Session ID', value: `#${session.id}`, inline: true },
        { name: '🕐 Started', value: `<t:${Math.floor(new Date(session.join_time).getTime() / 1000)}:t>`, inline: true },
        { name: '🕐 Ended', value: `<t:${Math.floor(Date.now() / 1000)}:t>`, inline: true }
      )
      .setTimestamp();

    if (imageUrl) {
      embed.setImage(imageUrl);
    }

    // Update the original message if it exists
    if (session.log_message_id) {
      try {
        const originalMessage = await logChannel.messages.fetch(session.log_message_id);
        await originalMessage.edit({ components: [] }); // Remove buttons
      } catch (error) {
        console.log('Could not update original message');
      }
    }

    await logChannel.send({ embeds: [embed] });
    sessionMessages.delete(session.user_id);
    
    console.log(`📊 Posted session summary for ${session.user_name} (${completionType})`);
  } catch (error) {
    console.error('Error posting session summary:', error);
  }
}

/**
 * Update existing session embed with completion status
 */
async function updateSessionEmbed(
  client: Client,
  guildId: string,
  session: any,
  duration: number,
  completionType: 'finished' | 'stopped' | 'break' | 'timeout',
  imageUrl?: string
): Promise<void> {
  try {
    const config = loadConfig();
    const guildConfig = config.guilds[guildId];
    
    if (!guildConfig?.logChannelId || !session.log_message_id) {
      // Fallback to posting summary if no message to update
      await postSessionSummary(client, guildId, session, duration, completionType, imageUrl);
      return;
    }

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;

    const logChannel = guild.channels.cache.get(guildConfig.logChannelId) as TextChannel;
    if (!logChannel) return;

    const message = await logChannel.messages.fetch(session.log_message_id);
    if (!message) {
      await postSessionSummary(client, guildId, session, duration, completionType, imageUrl);
      return;
    }

    const hours = Math.floor(duration / 60);
    const minutes = duration % 60;
    const durationText = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;

    let color: number;
    let statusEmoji: string;
    let statusText: string;

    switch (completionType) {
      case 'finished':
        color = 0x57f287;
        statusEmoji = '✅';
        statusText = 'Task Completed';
        break;
      case 'stopped':
        color = 0xfee75c;
        statusEmoji = '⏹️';
        statusText = 'Stopped (Unfinished)';
        break;
      case 'break':
        color = 0x5865f2;
        statusEmoji = '☕';
        statusText = 'Break Time';
        break;
      case 'timeout':
        color = 0xed4245;
        statusEmoji = '⚠️';
        statusText = 'Session Timeout';
        break;
      default:
        color = 0x747f8d;
        statusEmoji = '❓';
        statusText = 'Unknown';
    }

    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(`${statusEmoji} ${statusText}`)
      .setDescription(`Focus session summary for <@${session.user_id}>`)
      .addFields(
        { name: '⏱️ Duration', value: durationText, inline: true },
        { name: '📊 Session ID', value: `#${session.id}`, inline: true },
        { name: '🕐 Started', value: `<t:${Math.floor(new Date(session.join_time).getTime() / 1000)}:t>`, inline: true },
        { name: '🕐 Ended', value: `<t:${Math.floor(Date.now() / 1000)}:t>`, inline: true }
      )
      .setTimestamp();

    // Add task field if session had a linked task
    if (session.task_name) {
      const taskTime = session.task_start_time ? new Date(session.task_start_time).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '';
      embed.addFields({
        name: '📋 Task',
        value: `${session.task_name}${taskTime ? ` (${taskTime})` : ''}`,
        inline: false
      });
    }

    if (imageUrl) {
      embed.setImage(imageUrl);
    }

    await message.edit({ embeds: [embed], components: [] });
    sessionMessages.delete(session.user_id);
    
    console.log(`✏️ Updated session embed for ${session.user_name} (${completionType})`);
  } catch (error) {
    console.error('Error updating session embed:', error);
    // Fallback to posting summary
    await postSessionSummary(client, guildId, session, duration, completionType, imageUrl);
  }
}

/**
 * Schedule timeout for unresponsive user after leaving
 */
export function scheduleSessionTimeout(
  client: Client,
  guildId: string,
  userId: string,
  userName: string
): void {
  const timeoutKey = `${guildId}-${userId}`;
  
  // Clear any existing timeout
  if (sessionTimeouts.has(timeoutKey)) {
    const timeouts = sessionTimeouts.get(timeoutKey)!;
    if (timeouts.ping) clearTimeout(timeouts.ping);
    if (timeouts.final) clearTimeout(timeouts.final);
  }

  const timeouts: { ping?: NodeJS.Timeout; final?: NodeJS.Timeout } = {};

  // Wait 1 minute, then ping user
  timeouts.ping = setTimeout(async () => {
    try {
      // Check if session still active before sending ping
      const { getActiveSession, getActiveBreak } = require('../database/queries');
      const activeSession = await getActiveSession(userId);
      
      if (!activeSession) {
        // Session already ended, clear timeout
        sessionTimeouts.delete(timeoutKey);
        return;
      }

      // Check if user is on break (may have been logged after initial check)
      const activeBreak = await getActiveBreak(userId);
      if (activeBreak) {
        // User is on break, don't send timeout warning
        sessionTimeouts.delete(timeoutKey);
        return;
      }

      const config = loadConfig();
      const guildConfig = config.guilds[guildId];
      
      if (!guildConfig?.logChannelId) return;

      const guild = client.guilds.cache.get(guildId);
      if (!guild) return;

      // Check if user is currently back in the voice channel
      // Fetch member to ensure we have latest voice state
      let member = guild.members.cache.get(userId);
      if (!member) {
        try {
          member = await guild.members.fetch(userId);
        } catch (error) {
          console.error(`Error fetching member ${userId}:`, error);
        }
      }
      
      console.log(`[TIMEOUT CHECK] ${userName} voice state: channelId=${member?.voice.channelId}, target=${guildConfig.voiceChannelId}`);
      
      if (member?.voice.channelId === guildConfig.voiceChannelId) {
        // User is back in the voice channel, cancel timeout
        console.log(`✅ ${userName} is back in voice channel, cancelling timeout`);
        sessionTimeouts.delete(timeoutKey);
        return;
      }

      const logChannel = guild.channels.cache.get(guildConfig.logChannelId) as TextChannel;
      if (!logChannel) return;

      await logChannel.send(
        `⚠️ <@${userId}> You left the focus session. Please mark your session status within 5 minutes:\n` +
        `• Use \`/finish\` if you completed your task\n` +
        `• Use \`/stop\` if the task is unfinished\n` +
        `• Use \`/break\` if you're taking a break`
      );

      // Wait another 5 minutes, then mark as timeout
      const storedTimeouts = sessionTimeouts.get(timeoutKey);
      if (storedTimeouts) {
        storedTimeouts.final = setTimeout(async () => {
          // Check again if session still active before timing out
          const stillActive = await getActiveSession(userId);
          
          if (!stillActive) {
            // Session already ended, clear timeout
            sessionTimeouts.delete(timeoutKey);
            return;
          }

          // Check if user is back in the voice channel
          const finalGuild = client.guilds.cache.get(guildId);
          if (finalGuild) {
            const config = loadConfig();
            const guildConfig = config.guilds[guildId];
            let member = finalGuild.members.cache.get(userId);
            if (!member) {
              try {
                member = await finalGuild.members.fetch(userId);
              } catch (error) {
                console.error(`Error fetching member ${userId}:`, error);
              }
            }
            
            console.log(`[FINAL TIMEOUT CHECK] ${userName} voice state: channelId=${member?.voice.channelId}, target=${guildConfig?.voiceChannelId}`);
            
            if (member?.voice.channelId === guildConfig?.voiceChannelId) {
              // User is back in the voice channel, cancel timeout
              console.log(`✅ ${userName} returned before final timeout, cancelling`);
              sessionTimeouts.delete(timeoutKey);
              return;
            }
          }

          await completeSession(client, guildId, userId, userName, 'timeout');
          sessionTimeouts.delete(timeoutKey);
        }, 5 * 60 * 1000);
      }
    } catch (error) {
      console.error('Error handling session timeout:', error);
    }
  }, 60 * 1000); // 1 minute

  sessionTimeouts.set(timeoutKey, timeouts);
}

/**
 * Cancel timeout (user marked session manually)
 */
export function cancelSessionTimeout(guildId: string, userId: string): void {
  const timeoutKey = `${guildId}-${userId}`;
  if (sessionTimeouts.has(timeoutKey)) {
    const timeouts = sessionTimeouts.get(timeoutKey)!;
    if (timeouts.ping) clearTimeout(timeouts.ping);
    if (timeouts.final) clearTimeout(timeouts.final);
    sessionTimeouts.delete(timeoutKey);
  }
}

/**
 * Update session embed to show break status
 */
export async function updateBreakStatus(
  client: Client,
  guildId: string,
  userId: string,
  breakDuration: number,
  breakEndTime: Date
): Promise<void> {
  try {
    const config = loadConfig();
    const guildConfig = config.guilds[guildId];
    
    if (!guildConfig?.logChannelId) return;

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;

    const logChannel = guild.channels.cache.get(guildConfig.logChannelId) as TextChannel;
    if (!logChannel) return;

    const messageId = sessionMessages.get(userId);
    if (!messageId) return;

    try {
      const message = await logChannel.messages.fetch(messageId);
      const embed = message.embeds[0];
      if (!embed) return;

      const updatedEmbed = EmbedBuilder.from(embed);
      
      // Update break status field
      const fields = updatedEmbed.data.fields || [];
      const breakFieldIndex = fields.findIndex(f => f.name === '☕ Break Status');
      
      if (breakFieldIndex !== -1) {
        fields[breakFieldIndex] = {
          name: '☕ Break Status',
          value: `On break (${breakDuration}m) - Return by <t:${Math.floor(breakEndTime.getTime() / 1000)}:t>`,
          inline: true
        };
        updatedEmbed.setFields(fields);
      }

      await message.edit({ embeds: [updatedEmbed] });
    } catch (error) {
      console.error('Error updating break status:', error);
    }
  } catch (error) {
    console.error('Error in updateBreakStatus:', error);
  }
}

/**
 * Schedule break end reminder and timeout
 */
export function scheduleBreakEnd(
  client: Client,
  guildId: string,
  userId: string,
  userName: string,
  breakDuration: number
): void {
  const breakKey = `${guildId}-${userId}`;
  
  // Clear any existing break timers
  if (breakTimeouts.has(breakKey)) {
    const timers = breakTimeouts.get(breakKey)!;
    if (timers.reminder) clearTimeout(timers.reminder);
    if (timers.timeout) clearTimeout(timers.timeout);
  }
  
  // Clear 2-hour break reminder when user takes a break
  if (twoHourBreakReminders.has(userId)) {
    clearTimeout(twoHourBreakReminders.get(userId)!);
    twoHourBreakReminders.delete(userId);
  }

  const timers: { reminder?: NodeJS.Timeout; timeout?: NodeJS.Timeout } = {};

  // Ping when break ends
  timers.reminder = setTimeout(async () => {
    try {
      const config = loadConfig();
      const guildConfig = config.guilds[guildId];
      
      if (!guildConfig?.logChannelId) return;

      const guild = client.guilds.cache.get(guildId);
      if (!guild) return;

      const logChannel = guild.channels.cache.get(guildConfig.logChannelId) as TextChannel;
      if (!logChannel) return;

      // Check if user is back
      const member = guild.members.cache.get(userId);
      const voiceChannel = member?.voice.channel;

      if (!voiceChannel || voiceChannel.id !== guildConfig.voiceChannelId) {
        await logChannel.send(`⏰ <@${userId}> Your break time is up! Please return to the focus channel.`);
      } else {
        // User already back, update break status to show they're back
        const messageId = sessionMessages.get(userId);
        if (messageId) {
          try {
            const message = await logChannel.messages.fetch(messageId);
            const embed = message.embeds[0];
            if (embed) {
              const updatedEmbed = EmbedBuilder.from(embed);
              const fields = updatedEmbed.data.fields || [];
              const breakFieldIndex = fields.findIndex(f => f.name === '☕ Break Status');
              
              if (breakFieldIndex !== -1) {
                fields[breakFieldIndex] = {
                  name: '☕ Break Status',
                  value: 'Not on break',
                  inline: true
                };
                updatedEmbed.setFields(fields);
                await message.edit({ embeds: [updatedEmbed] });
              }
            }
          } catch (error) {
            console.error('Error updating break status after return:', error);
          }
        }
      }
    } catch (error) {
      console.error('Error in break reminder:', error);
    }
  }, breakDuration * 60 * 1000);

  // Timeout 5 minutes after break ends
  timers.timeout = setTimeout(async () => {
    try {
      const config = loadConfig();
      const guildConfig = config.guilds[guildId];
      
      if (!guildConfig?.logChannelId) return;

      const guild = client.guilds.cache.get(guildId);
      if (!guild) return;

      const logChannel = guild.channels.cache.get(guildConfig.logChannelId) as TextChannel;
      if (!logChannel) return;

      // Check if user is back
      const member = guild.members.cache.get(userId);
      const voiceChannel = member?.voice.channel;

      if (!voiceChannel || voiceChannel.id !== guildConfig.voiceChannelId) {
        // User didn't return - end session as timeout
        await logChannel.send(`⚠️ <@${userId}> did not return from break. Session timed out.`);
        await completeSession(client, guildId, userId, userName, 'timeout');
        breakTimeouts.delete(breakKey);
      }
    } catch (error) {
      console.error('Error in break timeout:', error);
    }
  }, (breakDuration + 5) * 60 * 1000);

  breakTimeouts.set(breakKey, timers);
}

/**
 * Cancel break timers (user returned)
 */
export function cancelBreakTimeout(guildId: string, userId: string): void {
  const breakKey = `${guildId}-${userId}`;
  if (breakTimeouts.has(breakKey)) {
    const timers = breakTimeouts.get(breakKey)!;
    if (timers.reminder) clearTimeout(timers.reminder);
    if (timers.timeout) clearTimeout(timers.timeout);
    breakTimeouts.delete(breakKey);
  }
  
  // Reschedule 2-hour break reminder when user returns from break
  // The reminder will be scheduled from the break end time
  const db = getDb();
  if (cachedClient) {
    schedule2HourBreakReminder(cachedClient, guildId, userId, db).catch(err => {
      console.error('Error rescheduling 2-hour break reminder:', err);
    });
  }
}

export function setCachedClient(client: Client): void {
  cachedClient = client;
}

/**
 * Clear break status on embed when user returns
 */
export async function clearBreakStatus(
  client: Client,
  guildId: string,
  userId: string
): Promise<void> {
  try {
    const config = loadConfig();
    const guildConfig = config.guilds[guildId];
    
    if (!guildConfig?.logChannelId) return;

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;

    const logChannel = guild.channels.cache.get(guildConfig.logChannelId) as TextChannel;
    if (!logChannel) return;

    const messageId = sessionMessages.get(userId);
    if (!messageId) return;

    try {
      const message = await logChannel.messages.fetch(messageId);
      const embed = message.embeds[0];
      if (!embed) return;

      const updatedEmbed = EmbedBuilder.from(embed);
      const fields = updatedEmbed.data.fields || [];
      const breakFieldIndex = fields.findIndex(f => f.name === '☕ Break Status');
      
      if (breakFieldIndex !== -1) {
        fields[breakFieldIndex] = {
          name: '☕ Break Status',
          value: 'Not on break',
          inline: true
        };
        updatedEmbed.setFields(fields);
        await message.edit({ embeds: [updatedEmbed] });
      }
    } catch (error) {
      console.error('Error clearing break status:', error);
    }
  } catch (error) {
    console.error('Error in clearBreakStatus:', error);
  }
}
