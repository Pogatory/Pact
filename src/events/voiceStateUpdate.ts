import { Events, VoiceState, TextChannel } from 'discord.js';
import { logSessionStart as dbLogSessionStart, logSessionEnd, getActiveBreak, logBreakEnd, getActiveSession } from '../database/queries';
import { logSessionStart, scheduleSessionTimeout } from '../services/sessionService';
import { findCurrentOrUpcomingTask } from '../utils/taskUtils';
import { Config } from '../types';
import fs from 'fs';
import path from 'path';

function loadConfig(): Config {
  const configPath = path.join(__dirname, '..', '..', 'config.json');
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  } catch (error) {
    console.error('Error loading config.json:', error);
    return { reminderDelayMinutes: 3, guilds: {} };
  }
}

export const name = Events.VoiceStateUpdate;

export async function execute(oldState: VoiceState, newState: VoiceState): Promise<void> {
  try {
    if (!newState.guild) return;

    const config = loadConfig();
    const guildConfig = config.guilds[newState.guild.id];
    
    // Skip if guild not configured
    if (!guildConfig || !guildConfig.voiceChannelId) return;

    const userId = newState.id;
    const userName = newState.member?.user.username || 'Unknown';
    const targetChannelId = guildConfig.voiceChannelId;

    // Debug logging
    console.log(`[VOICE] ${userName}: oldChannel=${oldState.channelId} -> newChannel=${newState.channelId}, target=${targetChannelId}`);

    // User joined the target voice channel
    if (!oldState.channelId && newState.channelId === targetChannelId) {
      // Check if they have an active session (rejoining within timeout period)
      const existingSession = await getActiveSession(userId);
      
      if (existingSession) {
        // Rejoining existing session - cancel timeout
        const { cancelSessionTimeout } = require('../services/sessionService');
        cancelSessionTimeout(newState.guild.id, userId);
        console.log(`🔄 ${userName} rejoined existing session`);
      } else {
        // New session
        const sessionId = await dbLogSessionStart(userId, userName);
        console.log(`✅ ${userName} joined focus session`);
        
        // Try to auto-associate with current or upcoming calendar task
        const task = await findCurrentOrUpcomingTask(newState.guild.id, userId);
        if (task) {
          const { getDb } = require('../database/db');
          const db = getDb();
          await new Promise((resolve, reject) => {
            db.run(
              'UPDATE sessions SET task_id = ?, task_name = ?, task_start_time = ? WHERE id = ?',
              [task.id, task.name, task.startTime, sessionId],
              (err: Error) => {
                if (err) reject(err);
                else resolve(null);
              }
            );
          });
          console.log(`📋 Auto-linked session to task: ${task.name}`);
        }
        
        // Log to channel
        await logSessionStart(newState.client, newState.guild.id, userId, userName, sessionId);
      }

      // Check if they're returning from a break
      const activeBreak = await getActiveBreak(userId);
      if (activeBreak) {
        const breakEndTime = new Date(activeBreak.start_time);
        breakEndTime.setMinutes(breakEndTime.getMinutes() + activeBreak.break_duration_minutes);

        const now = new Date();
        const returnedOnTime = now <= new Date(breakEndTime.getTime() + 5 * 60 * 1000); // 5 min grace period

        await logBreakEnd(userId, returnedOnTime);

        // Cancel break timers since user returned
        const { cancelBreakTimeout, clearBreakStatus } = require('../services/sessionService');
        cancelBreakTimeout(newState.guild.id, userId);
        await clearBreakStatus(newState.client, newState.guild.id, userId);

        // No late message - either they're on time (within 5 min) or session will timeout
      }
    }

    // User left the target voice channel
    if (oldState.channelId === targetChannelId && !newState.channelId) {
      console.log(`📤 ${userName} left focus session`);
      
      // Check if they're on break - don't schedule timeout if on break
      const activeBreak = await getActiveBreak(userId);
      if (!activeBreak) {
        // Only schedule timeout if not on break
        scheduleSessionTimeout(newState.client, newState.guild.id, userId, userName);
      }
    }

    // User switched from target channel to another channel
    if (
      oldState.channelId === targetChannelId &&
      newState.channelId &&
      newState.channelId !== targetChannelId
    ) {
      console.log(`🔄 ${userName} switched from focus session`);
      
      // Check if they're on break
      const activeBreak = await getActiveBreak(userId);
      if (!activeBreak) {
        scheduleSessionTimeout(newState.client, newState.guild.id, userId, userName);
      }
    }

    // User switched from another channel to target channel
    if (
      oldState.channelId &&
      oldState.channelId !== targetChannelId &&
      newState.channelId === targetChannelId
    ) {
      // Check if they have an active session
      const existingSession = await getActiveSession(userId);
      
      if (existingSession) {
        // Rejoining existing session
        const { cancelSessionTimeout } = require('../services/sessionService');
        cancelSessionTimeout(newState.guild.id, userId);
        console.log(`🔄 ${userName} switched back to existing session`);
      } else {
        // New session
        const sessionId = await dbLogSessionStart(userId, userName);
        console.log(`🔄 ${userName} switched to focus session`);
        
        // Log to channel
        await logSessionStart(newState.client, newState.guild.id, userId, userName, sessionId);
      }
    }
  } catch (error) {
    console.error('Error handling voice state update:', error);
  }
}
