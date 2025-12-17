import { StringSelectMenuInteraction, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } from 'discord.js';
import { logBreakStart, logSessionEnd } from '../database/queries';

export async function handleBreakSelection(interaction: StringSelectMenuInteraction): Promise<void> {
  try {
    const selectedValue = interaction.values[0];

    // Check if custom duration was selected
    if (selectedValue === 'custom') {
      const modal = new ModalBuilder()
        .setCustomId('custom_break_modal')
        .setTitle('Custom Break Duration');

      const durationInput = new TextInputBuilder()
        .setCustomId('break_minutes')
        .setLabel('How many minutes do you need?')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('Enter number of minutes (e.g., 15)')
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(3);

      const row = new ActionRowBuilder<TextInputBuilder>().addComponents(durationInput);
      modal.addComponents(row);

      await interaction.showModal(modal);
      return;
    }

    // Parse the break duration from value (format: "short_5" or "long_15")
    const parts = selectedValue.split('_');
    const breakType = parts[0]; // 'short' or 'long'
    const breakDuration = parseInt(parts[1]);
    
    if (isNaN(breakDuration) || breakDuration <= 0) {
      await interaction.reply({
        content: '❌ Invalid break duration!',
        ephemeral: true,
      });
      return;
    }

    const userId = interaction.user.id;
    const userName = interaction.user.username;

    // Calculate focus duration from the current session
    const { getDb } = require('../database/db');
    const db = getDb();
    
    const session: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT * FROM sessions WHERE user_id = ? AND leave_time IS NULL ORDER BY join_time DESC LIMIT 1',
        [userId],
        (err: Error, row: any) => {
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
        (err: Error, row: any) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    const focusStartTime = lastBreak?.end_time ? new Date(lastBreak.end_time) : new Date(session.join_time);
    const focusDuration = Math.floor((Date.now() - focusStartTime.getTime()) / (1000 * 60));

    // Log the break start
    await logBreakStart(userId, userName, focusDuration, breakDuration, breakType);

    // End the current session with 'break' completion type
    await logSessionEnd(userId);

    const breakEndTime = new Date();
    breakEndTime.setMinutes(breakEndTime.getMinutes() + breakDuration);

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('☕ Break Started')
      .setDescription(`Enjoy your ${breakType} break!`)
      .addFields(
        { name: '⏱️ Focus Duration', value: `${focusDuration} minutes`, inline: true },
        { name: '☕ Break Duration', value: `${breakDuration} minutes`, inline: true },
        { name: '⏰ Return By', value: `<t:${Math.floor(breakEndTime.getTime() / 1000)}:t>`, inline: true }
      )
      .setFooter({ text: 'Return to the voice channel before time runs out!' })
      .setTimestamp();

    await interaction.update({
      embeds: [embed],
      components: [],
    });

    // Update session embed with break status
    const { updateBreakStatus, scheduleBreakEnd } = require('./sessionService');
    await updateBreakStatus(interaction.client, interaction.guildId!, userId, breakDuration, breakEndTime);
    
    // Schedule break end reminder and timeout
    scheduleBreakEnd(interaction.client, interaction.guildId!, userId, userName, breakDuration);
  } catch (error) {
    console.error('Error handling break selection:', error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: '❌ An error occurred while starting your break.',
        ephemeral: true,
      });
    }
  }
}

function scheduleBreakReminder(
  interaction: StringSelectMenuInteraction,
  userId: string,
  breakDuration: number
): void {
  // Add 4 minutes grace period
  const reminderTime = (breakDuration + 4) * 60 * 1000;

  setTimeout(async () => {
    try {
      if (!interaction.guildId) return;

      // Load config
      const configPath = require('path').join(__dirname, '..', '..', 'config.json');
      let config;
      try {
        config = JSON.parse(require('fs').readFileSync(configPath, 'utf-8'));
      } catch (error) {
        console.error('Error loading config:', error);
        return;
      }

      const guildConfig = config.guilds[interaction.guildId];
      if (!guildConfig || !guildConfig.voiceChannelId) return;

      // Check if user is back in voice channel
      const member = interaction.guild?.members.cache.get(userId);
      const voiceChannel = member?.voice.channel;

      if (!voiceChannel || voiceChannel.id !== guildConfig.voiceChannelId) {
        // User is not back, send reminder
        const channel = interaction.channel;
        if (channel && channel.isTextBased() && 'send' in channel) {
          await channel.send(`⚠️ <@${userId}> Your break time is up! Please return to the focus channel.`);
        }
      }
    } catch (error) {
      console.error('Error sending break reminder:', error);
    }
  }, reminderTime);
}
