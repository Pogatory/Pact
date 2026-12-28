import {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ChatInputCommandInteraction,
} from 'discord.js';
import { getActiveSession } from '../database/queries';

export const data = new SlashCommandBuilder()
  .setName('break')
  .setDescription('Take a break using the Flowmodoro framework');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const userId = interaction.user.id;

    // Check if user has an active session
    const activeSession = await getActiveSession(userId);

    if (!activeSession) {
      await interaction.reply({
        content: '❌ You need to be in an active focus session to take a break!',
        ephemeral: true,
      });
      return;
    }

    // Calculate focus duration since last break (or session start if no breaks)
    const now = new Date();
    const { getDb } = await import('../database/db');
    const db = getDb();
    
    const lastBreak: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT end_time FROM breaks WHERE user_id = ? AND start_time > ? AND end_time IS NOT NULL ORDER BY start_time DESC LIMIT 1',
        [userId, activeSession.join_time],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    const focusStartTime = lastBreak?.end_time ? new Date(lastBreak.end_time) : new Date(activeSession.join_time);
    const focusDurationMinutes = Math.floor((now.getTime() - focusStartTime.getTime()) / (1000 * 60));

    if (focusDurationMinutes < 5) {
      await interaction.reply({
        content: '❌ You need to focus for at least 5 minutes before taking a break!',
        ephemeral: true,
      });
      return;
    }

    // Calculate break durations using Flowmodoro
    const shortBreak = Math.floor(focusDurationMinutes * 0.2); // 20% of focus time
    const longBreak = Math.floor(focusDurationMinutes * 0.6); // 60% of focus time

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('☕ Break Time!')
      .setDescription(`You've focused for **${focusDurationMinutes} minutes**.\nChoose your break duration:`)
      .addFields(
        { name: '⏱️ Short Break (20%)', value: `${shortBreak} minutes`, inline: true },
        { name: '⏱️ Long Break (60%)', value: `${longBreak} minutes`, inline: true },
        { name: '✏️ Custom', value: 'Choose your own duration', inline: true }
      )
      .setFooter({ text: 'Flowmodoro Framework' })
      .setTimestamp();

    // Values must match what handleBreakSelection expects (short_<minutes>,
    // long_<minutes>, custom). The old values encoded the focus duration in
    // the middle, which made the handler use the wrong break length.
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('break_duration')
      .setPlaceholder('Select break duration')
      .addOptions([
        {
          label: `Short Break (${shortBreak} min)`,
          description: '20% of your focus time',
          value: `short_${shortBreak}`,
          emoji: '⚡',
        },
        {
          label: `Long Break (${longBreak} min)`,
          description: '60% of your focus time',
          value: `long_${longBreak}`,
          emoji: '🌙',
        },
        {
          label: 'Custom Duration',
          description: 'Set your own break time',
          value: 'custom',
          emoji: '✏️',
        },
      ]);

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu);

    await interaction.reply({
      embeds: [embed],
      components: [row],
      ephemeral: false,
    });
  } catch (error) {
    console.error('Error executing break command:', error);
    await interaction.reply({
      content: '❌ An error occurred while processing your break request.',
      ephemeral: true,
    });
  }
}
