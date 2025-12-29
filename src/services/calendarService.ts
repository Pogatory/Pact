import { Client, TextChannel } from 'discord.js';
import { getCalendarClient } from './googleAuth';
import { CalendarEvent } from '../types/calendar';
import { Config } from '../types';
import fs from 'fs';
import path from 'path';
import { getDb } from '../database/db';
import { randomUUID } from 'crypto';
import { logError } from '../utils/errorLogger';

const CHECK_INTERVAL = 60 * 1000; // Check every minute
const REMINDER_DELAY = 3; // Minutes after task start to send reminder
const activeReminders = new Map<string, { timeout: NodeJS.Timeout; eventTime: number }>();
const eventCache = new Map<string, { date: string; events: Map<string, any> }>(); // guildId-userId -> { date, events }
const authErrorsNotified = new Set<string>(); // Track calendars with auth errors already notified
let cachedClient: Client | null = null;

function setClient(client: Client): void {
  cachedClient = client;
}

// Removed notifyAdmin function - now using centralized errorLogger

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
 * Fetch upcoming events from a specific calendar
 */
async function fetchCalendarEvents(calendarId: string): Promise<CalendarEvent[]> {
  try {
    const calendar = await getCalendarClient();
    const now = new Date();
    
    // Only fetch today's events
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(now);
    endOfDay.setHours(23, 59, 59, 999);

    const response = await calendar.events.list({
      calendarId,
      timeMin: startOfDay.toISOString(),
      timeMax: endOfDay.toISOString(),
      singleEvents: true,
      orderBy: 'startTime',
    });

    if (!response.data || !response.data.items) {
      return [];
    }

    const events = response.data.items || [];

    return events
      .filter((event: any) => event.start?.dateTime && event.end?.dateTime)
      .map((event: any) => ({
        id: event.id!,
        summary: event.summary || 'Untitled Event',
        description: event.description || undefined,
        start: new Date(event.start!.dateTime!),
        end: new Date(event.end!.dateTime!),
        userId: '', // Will be set by caller
      }));
  } catch (error: any) {
    // Only notify about auth errors once per calendar
    if (!authErrorsNotified.has(calendarId)) {
      authErrorsNotified.add(calendarId);
      
      if (error?.response?.data?.error === 'invalid_grant') {
        const errorMsg = `Google Calendar authentication failed for ${calendarId}: Token expired or revoked. Please re-authenticate using 'npm run setup-calendar'`;
        await logError(errorMsg, 'Calendar Authentication', true);
      } else if (error?.code === 404) {
        const errorMsg = `Calendar not found: ${calendarId}. It may have been deleted.`;
        await logError(errorMsg, 'Calendar Not Found', true);
      } else if (error?.code === 'ENOTFOUND' || error?.code === 'ETIMEDOUT') {
        const errorMsg = `Network error while fetching calendar ${calendarId}. Check internet connection.`;
        await logError(errorMsg, 'Calendar Network Error', true);
      } else {
        const errorMsg = `Error fetching calendar events for ${calendarId}: ${error?.message || 'Unknown error'}`;
        await logError(error, 'Calendar Fetch Error', true);
      }
    }
    return [];
  }
}

/**
 * Detect changes in calendar events
 * Excludes "created" events (new tasks don't require justification)
 */
function detectEventChanges(
  guildId: string,
  userId: string,
  oldEvents: Map<string, any>,
  newEvents: CalendarEvent[]
): Array<{ eventId: string; eventTitle: string; changeType: string; oldValue: string; newValue: string }> {
  const changes: Array<{ eventId: string; eventTitle: string; changeType: string; oldValue: string; newValue: string }> = [];
  const newEventsMap = new Map(newEvents.map(e => [e.id, e]));

  // Check for deleted events
  for (const [eventId, oldEvent] of oldEvents.entries()) {
    if (new Date(oldEvent.start).getDate() !== new Date().getDate()) {
      // Skip events not from today
      continue;
    }

    if (!newEventsMap.has(eventId)) {
      changes.push({
        eventId,
        eventTitle: oldEvent.summary,
        changeType: 'deleted',
        oldValue: JSON.stringify({ summary: oldEvent.summary, start: oldEvent.start, end: oldEvent.end }),
        newValue: '',
      });
    }
  }

  // Check for new and modified events
  for (const newEvent of newEvents) {
    const oldEvent = oldEvents.get(newEvent.id);

    if (!oldEvent) {
      // New event - don't ask for justification for created tasks
      // This is intentional task creation, not a modification
      // Skip logging as a "change" that needs justification
      continue;
    } else {
      // Check for modifications
      if (oldEvent.summary !== newEvent.summary) {
        changes.push({
          eventId: newEvent.id,
          eventTitle: newEvent.summary,
          changeType: 'title_changed',
          oldValue: oldEvent.summary,
          newValue: newEvent.summary,
        });
      }

      const oldStart = new Date(oldEvent.start).getTime();
      const newStart = new Date(newEvent.start).getTime();
      if (oldStart !== newStart) {
        changes.push({
          eventId: newEvent.id,
          eventTitle: newEvent.summary,
          changeType: 'time_changed',
          oldValue: new Date(oldEvent.start).toISOString(),
          newValue: new Date(newEvent.start).toISOString(),
        });
      }
    }
  }

  return changes;
}

/**
 * Log calendar changes to database
 */
async function logCalendarChanges(
  guildId: string,
  userId: string,
  changes: Array<{ eventId: string; eventTitle: string; changeType: string; oldValue: string; newValue: string }>
): Promise<string> {
  if (changes.length === 0) return '';

  const db = getDb();
  const changeGroupId = randomUUID();
  const detectedAt = new Date().toISOString();

  for (const change of changes) {
    await new Promise<void>((resolve, reject) => {
      db.run(
        `INSERT INTO calendar_changes 
         (user_id, guild_id, event_id, event_title, change_type, old_value, new_value, detected_at, change_group_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, guildId, change.eventId, change.eventTitle, change.changeType, change.oldValue, change.newValue, detectedAt, changeGroupId],
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });
  }

  console.log(`📝 Logged ${changes.length} calendar change(s) for user ${userId} (group: ${changeGroupId})`);
  
  return changeGroupId;
}

/**
 * Send justification request ping
 */
async function sendJustificationRequest(
  client: Client,
  guildId: string,
  userId: string,
  changeGroupId: string,
  changes: Array<{ eventId: string; eventTitle: string; changeType: string; oldValue: string; newValue: string }>
): Promise<void> {
  try {
    const db = getDb();
    
    // Get user's personal channel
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
      console.log(`No personal channel configured for user ${userId}`);
      return;
    }

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;

    const channel = guild.channels.cache.get(userSettings.personal_channel_id) as TextChannel;
    if (!channel) return;

    // Build change description
    const changeDesc = changes.map(c => {
      switch (c.changeType) {
        case 'created': return `➕ Created: ${c.eventTitle}`;
        case 'deleted': return `➖ Deleted: ${c.eventTitle}`;
        case 'title_changed': return `✏️ Renamed: ${c.oldValue} → ${c.newValue}`;
        case 'time_changed':
          const oldT = new Date(c.oldValue).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
          const newT = new Date(c.newValue).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
          return `🕐 ${c.eventTitle}: ${oldT} → ${newT}`;
        default: return `• ${c.eventTitle}`;
      }
    }).slice(0, 3).join('\n');

    const message = await channel.send(
      `⚠️ <@${userId}> Calendar change detected!\n\n${changeDesc}${changes.length > 3 ? `\n_...and ${changes.length - 3} more_` : ''}\n\n📝 Please use \`/justify\` to explain why these changes were made.`
    );

    // Store message ID for later editing
    await new Promise<void>((resolve, reject) => {
      db.run(
        'UPDATE calendar_changes SET justification_message_id = ? WHERE change_group_id = ?',
        [message.id, changeGroupId],
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });

    console.log(`📨 Sent justification request to ${userId} for ${changes.length} change(s)`);
  } catch (error) {
    console.error('Error sending justification request:', error);
  }
}

/**
 * Check if user is in the designated voice channel
 */
function isUserInVoiceChannel(client: Client, guildId: string, userId: string, channelId: string): boolean {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return false;

  const member = guild.members.cache.get(userId);
  if (!member) return false;

  return member.voice.channelId === channelId;
}

/**
 * Send reminder to user
 */
async function sendReminder(
  client: Client,
  guildId: string,
  userId: string,
  event: CalendarEvent
): Promise<void> {
  try {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return;

    const config = loadConfig();
    const guildConfig = config.guilds[guildId];
    if (!guildConfig || !guildConfig.voiceChannelId) return;

    const db = getDb();
    
    // Get user's personal channel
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

    let channel: TextChannel | undefined;
    
    if (userSettings?.personal_channel_id) {
      // Use personal channel if configured
      channel = guild.channels.cache.get(userSettings.personal_channel_id) as TextChannel;
    }
    
    if (!channel) {
      // Fall back to finding a general channel
      channel = guild.channels.cache.find(
        ch => ch.isTextBased() && ch.name.includes('general')
      ) as TextChannel;
    }

    if (!channel) {
      console.warn(`No suitable text channel found for user ${userId} in guild ${guildId}`);
      return;
    }

    await channel.send(
      `⚠️ <@${userId}> Reminder: Your task "${event.summary}" started ${REMINDER_DELAY} minutes ago! Please join <#${guildConfig.voiceChannelId}> to track your focus time.`
    );
    
    console.log(`📨 Sent reminder to ${userId} for event: ${event.summary}`);
  } catch (error) {
    console.error('Error sending reminder:', error);
  }
}

/**
 * Schedule a reminder for an event
 */
function scheduleReminder(
  client: Client,
  guildId: string,
  userId: string,
  event: CalendarEvent,
  voiceChannelId: string
): void {
  const reminderKey = `${guildId}-${userId}-${event.id}`;
  const eventTime = new Date(event.start).getTime();
  
  // Check if reminder is already scheduled with the same time
  const existing = activeReminders.get(reminderKey);
  if (existing && existing.eventTime === eventTime) {
    // Already scheduled for the same time, don't reschedule
    return;
  }
  
  // Event time changed or not scheduled yet - cancel old reminder if exists
  if (existing) {
    clearTimeout(existing.timeout);
    activeReminders.delete(reminderKey);
    console.log(`🔄 Rescheduling reminder for ${userId} - "${event.summary}"`);
  }

  const reminderTime = new Date(event.start);
  reminderTime.setMinutes(reminderTime.getMinutes() + REMINDER_DELAY);
  
  const now = new Date();
  const delay = reminderTime.getTime() - now.getTime();

  // Only schedule if in the future
  if (delay > 0) {
    const timeout = setTimeout(async () => {
      // Check if user is already in voice channel - don't send reminder if they are
      if (!isUserInVoiceChannel(client, guildId, userId, voiceChannelId)) {
        await sendReminder(client, guildId, userId, event);
      } else {
        console.log(`⏭️  Skipped reminder for ${userId} - already in voice channel`);
      }
      activeReminders.delete(reminderKey);
    }, delay);

    activeReminders.set(reminderKey, { timeout, eventTime });
    console.log(`⏰ Scheduled reminder for ${userId} - "${event.summary}" at ${reminderTime.toLocaleString()}`);
  }
}

/**
 * Check all calendars for upcoming events
 */
async function checkCalendars(client: Client): Promise<void> {
  const config = loadConfig();
  
  for (const [guildId, guildConfig] of Object.entries(config.guilds)) {
    if (!guildConfig.googleCalendar || !guildConfig.voiceChannelId) continue;

    for (const [key, calendarConfig] of Object.entries(guildConfig.googleCalendar)) {
      try {
        const events = await fetchCalendarEvents(calendarConfig.calendarId);
        const cacheKey = `${guildId}-${calendarConfig.userId}`;
        const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
        
        // Get cached data
        const cachedData = eventCache.get(cacheKey);
        
        // Check if this is a day transition (prevents false positives at midnight)
        if (cachedData && cachedData.date !== today) {
          // Date changed - clear old cache without comparing
          console.log(`📅 Date changed from ${cachedData.date} to ${today} for ${calendarConfig.userId} - skipping comparison`);
        } else if (!cachedData) {
          // First time fetching for this user
          console.log(`🆕 First fetch for ${calendarConfig.userId} - initializing cache`);
        } else if (cachedData.date === today && cachedData.events.size > 0) {
          // Same day comparison - check for actual changes
          const changes = detectEventChanges(guildId, calendarConfig.userId, cachedData.events, events);
          if (changes.length > 0) {
            console.log(`📝 Detected ${changes.length} change(s) for ${calendarConfig.userId}: ${changes.map(c => c.changeType).join(', ')}`);
            
            // Cancel reminders for changed/deleted events
            for (const change of changes) {
              if (change.changeType === 'time_changed' || change.changeType === 'deleted') {
                const reminderKey = `${guildId}-${calendarConfig.userId}-${change.eventId}`;
                const existing = activeReminders.get(reminderKey);
                if (existing) {
                  clearTimeout(existing.timeout);
                  activeReminders.delete(reminderKey);
                  console.log(`🔕 Cancelled old reminder for ${change.eventTitle} (${change.changeType})`);
                }
              }
            }
            
            const changeGroupId = await logCalendarChanges(guildId, calendarConfig.userId, changes);
            await sendJustificationRequest(client, guildId, calendarConfig.userId, changeGroupId, changes);
          }
        }

        // Update cache with today's date
        const newCache = new Map(events.map(e => [e.id, { summary: e.summary, start: e.start, end: e.end }]));
        eventCache.set(cacheKey, { date: today, events: newCache });
        
        for (const event of events) {
          event.userId = calendarConfig.userId;
          scheduleReminder(client, guildId, calendarConfig.userId, event, guildConfig.voiceChannelId);
        }
      } catch (error: any) {
        // Already logged in fetchCalendarEvents, just continue
        continue;
      }
    }
  }
}

/**
 * Start monitoring calendars
 */
export function startCalendarMonitoring(client: Client): void {
  console.log('📅 Calendar monitoring service started');
  setClient(client);
  
  // Initial check
  checkCalendars(client).catch(err => {
    console.error('Error in initial calendar check:', err);
    console.log('ℹ️  Calendar monitoring will continue. Make sure credentials.json and token.json are set up.');
  });
  
  // Check every minute
  setInterval(() => {
    checkCalendars(client).catch(err => {
      console.error('Error checking calendars:', err);
    });
  }, CHECK_INTERVAL);
}

/**
 * Get calendar events for a date range
 */
export async function getCalendarEvents(
  calendarId: string,
  startDate: Date,
  endDate: Date
): Promise<CalendarEvent[]> {
  try {
    const calendar = await getCalendarClient();

    const response = await calendar.events.list({
      calendarId,
      timeMin: startDate.toISOString(),
      timeMax: endDate.toISOString(),
      singleEvents: true,
      orderBy: 'startTime',
    });

    const events = response.data.items || [];
    return events
      .filter(event => event.start?.dateTime && event.end?.dateTime)
      .map(event => ({
        id: event.id!,
        summary: event.summary || 'Untitled Event',
        description: event.description || undefined,
        start: new Date(event.start!.dateTime!),
        end: new Date(event.end!.dateTime!),
        userId: '',
      }));
  } catch (error) {
    console.error(`Error fetching calendar events:`, error);
    return [];
  }
}
