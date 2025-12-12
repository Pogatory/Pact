import { Client, TextChannel } from 'discord.js';
import { getCalendarClient } from './googleAuth';
import { CalendarEvent } from '../types/calendar';
import { Config } from '../types';
import fs from 'fs';
import path from 'path';

const CHECK_INTERVAL = 60 * 1000; // Check every minute
const REMINDER_DELAY = 3; // Minutes after task start to send reminder
const activeReminders = new Map<string, NodeJS.Timeout>();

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
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const response = await calendar.events.list({
      calendarId,
      timeMin: now.toISOString(),
      timeMax: endOfDay.toISOString(),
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
        userId: '', // Will be set by caller
      }));
  } catch (error) {
    console.error(`Error fetching calendar events for ${calendarId}:`, error);
    return [];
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

    // Find a suitable channel to send the reminder
    const channel = guild.channels.cache.find(
      ch => ch.isTextBased() && ch.name.includes('general')
    ) as TextChannel;

    if (!channel) {
      console.warn(`No suitable text channel found in guild ${guildId}`);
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
  
  // Don't schedule if already scheduled
  if (activeReminders.has(reminderKey)) return;

  const reminderTime = new Date(event.start);
  reminderTime.setMinutes(reminderTime.getMinutes() + REMINDER_DELAY);
  
  const now = new Date();
  const delay = reminderTime.getTime() - now.getTime();

  // Only schedule if in the future
  if (delay > 0) {
    const timeout = setTimeout(async () => {
      // Check if user is in voice channel
      if (!isUserInVoiceChannel(client, guildId, userId, voiceChannelId)) {
        await sendReminder(client, guildId, userId, event);
      }
      activeReminders.delete(reminderKey);
    }, delay);

    activeReminders.set(reminderKey, timeout);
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
        
        for (const event of events) {
          event.userId = calendarConfig.userId;
          scheduleReminder(client, guildId, calendarConfig.userId, event, guildConfig.voiceChannelId);
        }
      } catch (error) {
        console.error(`Error processing calendar for ${key}:`, error);
      }
    }
  }
}

/**
 * Start monitoring calendars
 */
export function startCalendarMonitoring(client: Client): void {
  console.log('📅 Calendar monitoring service started');
  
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
