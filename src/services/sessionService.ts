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
        { name: '📊 Session ID', value: `#${sessionId}`, inline: true }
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
    
    console.log(`📋 Logged session start for ${userName} (ID: ${sessionId})`);
  } catch (error) {
    console.error('Error logging session start:', error);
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
      const config = loadConfig();
      const guildConfig = config.guilds[guildId];
      
      if (!guildConfig?.logChannelId) return;

      const guild = client.guilds.cache.get(guildId);
      if (!guild) return;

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
