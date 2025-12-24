import { Events, Interaction, ActionRowBuilder, StringSelectMenuBuilder } from 'discord.js';
import { handleBreakSelection } from '../services/breakService';
import { completeSession, cancelSessionTimeout } from '../services/sessionService';
import { getDb } from '../database/db';

export const name = Events.InteractionCreate;

export async function execute(interaction: Interaction): Promise<void> {
  if (interaction.isChatInputCommand()) {
    const command = (interaction.client as any).commands.get(interaction.commandName);

    if (!command) {
      console.error(`No command matching ${interaction.commandName} was found.`);
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(`Error executing ${interaction.commandName}:`, error);
      const errorMessage = {
        content: 'There was an error while executing this command!',
        ephemeral: true,
      };

      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(errorMessage);
      } else {
        await interaction.reply(errorMessage);
      }
    }
  } else if (interaction.isStringSelectMenu()) {
    // Handle break duration selection
    if (interaction.customId === 'break_duration') {
      await handleBreakSelection(interaction);
    } else if (interaction.customId === 'select_task') {
      await handleTaskSelection(interaction);
    }
  } else if (interaction.isModalSubmit()) {
    // Handle custom break modal
    if (interaction.customId === 'custom_break_modal') {
      await handleCustomBreakModal(interaction);
    }
  } else if (interaction.isButton()) {
    // Handle session completion buttons
    if (interaction.customId.startsWith('session_')) {
      await handleSessionButton(interaction);
    }
  }
}

async function handleSessionButton(interaction: any): Promise<void> {
  try {
    if (!interaction.guildId) return;

    // Defer reply immediately to prevent timeout (Discord requires response within 3 seconds)
    await interaction.deferReply({ ephemeral: false });

    const [, action, sessionIdStr] = interaction.customId.split('_');
    const sessionId = parseInt(sessionIdStr);

    // Get session from database
    const db = getDb();
    const session: any = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM sessions WHERE id = ?', [sessionId], (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });

    if (!session) {
      await interaction.editReply({
        content: '❌ Session not found.',
      });
      return;
    }

    // Verify it's the same user
    if (session.user_id !== interaction.user.id) {
      await interaction.editReply({
        content: '❌ This is not your session!',
      });
      return;
    }

    // Check if already completed
    if (session.leave_time) {
      await interaction.editReply({
        content: '❌ This session has already ended.',
      });
      return;
    }

    // Cancel timeouts
    cancelSessionTimeout(interaction.guildId, interaction.user.id);

    // Handle different actions
    if (action === 'finish') {
      await completeSession(
        interaction.client,
        interaction.guildId,
        interaction.user.id,
        interaction.user.username,
        'finished'
      );
      await interaction.editReply({
        content: '✅ Session marked as completed! Use `/upload` to add a screenshot if you have one.',
      });
    } else if (action === 'stop') {
      await completeSession(
        interaction.client,
        interaction.guildId,
        interaction.user.id,
        interaction.user.username,
        'stopped'
      );
      await interaction.editReply({
        content: '⏹️ Session marked as stopped (unfinished).',
      });
    } else if (action === 'break') {
      // Calculate focus duration since last break (or session start)
      const db = getDb();
      const lastBreak: any = await new Promise((resolve, reject) => {
        db.get(
          'SELECT end_time FROM breaks WHERE user_id = ? AND start_time > ? AND end_time IS NOT NULL ORDER BY start_time DESC LIMIT 1',
          [interaction.user.id, session.join_time],
          (err, row) => {
            if (err) reject(err);
            else resolve(row);
          }
        );
      });

      const focusStartTime = lastBreak?.end_time ? new Date(lastBreak.end_time) : new Date(session.join_time);
      const focusDuration = Math.floor((Date.now() - focusStartTime.getTime()) / (1000 * 60));
      const shortBreak = Math.max(1, Math.floor(focusDuration * 0.2));
      const longBreak = Math.max(2, Math.floor(focusDuration * 0.6));

      // Build options array, avoiding duplicates
      const options = [];
      
      // Add short break if valid
      if (shortBreak > 0) {
        options.push({
          label: `Short Break (${shortBreak} min)`,
          description: '20% of your focus time (Flowmodoro)',
          value: `short_${shortBreak}`,
        });
      }
      
      // Add long break if different from short break
      if (longBreak > 0 && longBreak !== shortBreak) {
        options.push({
          label: `Long Break (${longBreak} min)`,
          description: '60% of your focus time (Flowmodoro)',
          value: `long_${longBreak}`,
        });
      }
      
      // Always add custom option
      options.push({
        label: 'Custom Duration',
        description: 'Choose your own break time',
        value: 'custom',
      });

      // Show Flowmodoro break options directly
      const row = new ActionRowBuilder<StringSelectMenuBuilder>()
        .addComponents(
          new StringSelectMenuBuilder()
            .setCustomId('break_duration')
            .setPlaceholder('Select break duration')
            .addOptions(options)
        );

      await interaction.editReply({
        content: `☕ **Break Time!**\n\nYou focused for **${focusDuration} minutes**. Choose your break duration:`,
        components: [row],
      });
    }
  } catch (error) {
    console.error('Error handling session button:', error);
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({
          content: '❌ An error occurred.',
        });
      } else {
        await interaction.reply({
          content: '❌ An error occurred.',
          ephemeral: true,
        });
      }
    } catch (replyError) {
      console.error('Failed to send error message:', replyError);
    }
  }
}

async function handleCustomBreakModal(interaction: any): Promise<void> {
  try {
    const breakMinutes = parseInt(interaction.fields.getTextInputValue('break_minutes'));

    if (isNaN(breakMinutes) || breakMinutes <= 0 || breakMinutes > 999) {
      await interaction.reply({
        content: '❌ Please enter a valid number between 1 and 999 minutes.',
        ephemeral: true,
      });
      return;
    }

    const userId = interaction.user.id;
    const userName = interaction.user.username;

    // Get active session
    const db = getDb();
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
      await interaction.reply({
        content: '❌ No active session found!',
        ephemeral: true,
      });
      return;
    }

    // Calculate focus duration since last break (or session start)
    const lastBreak: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT end_time FROM breaks WHERE user_id = ? AND start_time > ? AND end_time IS NOT NULL ORDER BY start_time DESC LIMIT 1',
        [userId, session.join_time],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    const focusStartTime = lastBreak?.end_time ? new Date(lastBreak.end_time) : new Date(session.join_time);
    const focusDuration = Math.floor((Date.now() - focusStartTime.getTime()) / (1000 * 60));

    // Import required functions
    const { logBreakStart, logSessionEnd } = require('../database/queries');
    const { EmbedBuilder } = require('discord.js');

    // Log the break start
    await logBreakStart(userId, userName, focusDuration, breakMinutes, 'custom');

    // End the current session with 'break' completion type
    await logSessionEnd(userId);

    const breakEndTime = new Date();
    breakEndTime.setMinutes(breakEndTime.getMinutes() + breakMinutes);

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('☕ Break Started')
      .setDescription(`Enjoy your custom break!`)
      .addFields(
        { name: '⏱️ Focus Duration', value: `${focusDuration} minutes`, inline: true },
        { name: '☕ Break Duration', value: `${breakMinutes} minutes`, inline: true },
        { name: '⏰ Return By', value: `<t:${Math.floor(breakEndTime.getTime() / 1000)}:t>`, inline: true }
      )
      .setFooter({ text: 'Return to the voice channel before time runs out!' })
      .setTimestamp();

    await interaction.reply({
      embeds: [embed],
      ephemeral: false,
    });

  } catch (error) {
    console.error('Error handling custom break modal:', error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: '❌ An error occurred while starting your break.',
        ephemeral: true,
      });
    }
  }
}

async function handleTaskSelection(interaction: any): Promise<void> {
  try {
    const userId = interaction.user.id;
    const selectedValue = interaction.values[0];
    
    // Parse value: "eventId|taskName|startTime"
    const [taskId, taskName, taskStartTime] = selectedValue.split('|');

    // Update active session with task info
    const db = getDb();
    const session: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT * FROM sessions WHERE user_id = ? AND leave_time IS NULL',
        [userId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    if (!session) {
      await interaction.update({
        content: '❌ No active session found!',
        components: [],
      });
      return;
    }

    await new Promise((resolve, reject) => {
      db.run(
        `UPDATE sessions 
         SET task_id = ?, task_name = ?, task_start_time = ?
         WHERE id = ?`,
        [taskId, taskName, taskStartTime, session.id],
        (err) => {
          if (err) reject(err);
          else resolve(null);
        }
      );
    });

    const startTime = new Date(taskStartTime);
    const timeStr = startTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

    await interaction.update({
      content: `✅ **Task Linked!**\n\nYour session is now associated with:\n📋 **${taskName}**\n🕐 Scheduled for ${timeStr}`,
      components: [],
    });

    // Update the session message to show the task
    if (session.log_message_id && interaction.guildId) {
      try {
        const { loadConfig } = require('../utils/timeUtils');
        const config = loadConfig();
        const guildConfig = config.guilds[interaction.guildId];
        
        if (guildConfig?.logChannelId) {
          const logChannel = interaction.guild.channels.cache.get(guildConfig.logChannelId);
          if (logChannel && 'messages' in logChannel) {
            const message = await logChannel.messages.fetch(session.log_message_id);
            if (message && message.embeds[0]) {
              const { EmbedBuilder } = require('discord.js');
              const embed = EmbedBuilder.from(message.embeds[0]);
              
              // Update or add task field
              const existingFields = embed.data.fields || [];
              const taskFieldIndex = existingFields.findIndex((f: any) => f.name === '📋 Current Task');
              
              if (taskFieldIndex >= 0) {
                existingFields[taskFieldIndex] = {
                  name: '📋 Current Task',
                  value: `${taskName} (${timeStr})`,
                  inline: false
                };
              } else {
                existingFields.push({
                  name: '📋 Current Task',
                  value: `${taskName} (${timeStr})`,
                  inline: false
                });
              }
              
              embed.setFields(existingFields);
              await message.edit({ embeds: [embed] });
            }
          }
        }
      } catch (error) {
        console.error('Error updating session message:', error);
      }
    }

    console.log(`📋 Linked session for ${interaction.user.username} to task: ${taskName}`);
  } catch (error) {
    console.error('Error handling task selection:', error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: '❌ An error occurred while linking the task.',
        ephemeral: true,
      });
    }
  }
}
