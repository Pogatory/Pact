import { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import { getDb } from '../database/db';
import { logError } from '../utils/errorLogger';

export const data = new SlashCommandBuilder()
  .setName('modify-session')
  .setDescription('Modify the end time of your most recent session')
  .addStringOption(option =>
    option
      .setName('time')
      .setDescription('Set end time with New York timezone (e.g. 14:30). A timestamp from the future will be adjusted to the previous day.')
      .setRequired(true)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await interaction.deferReply({ ephemeral: true });

    const userId = interaction.user.id;
    const timeInput = interaction.options.get('time', true).value as string;
    const db = getDb();

    if (!/^\d{1,2}:\d{2}$/.test(timeInput)) {
      await interaction.editReply({
        content:
          "❌ Time format is invalid. Please use HH:MM format (e.g. 14:30).",
      });
      return;
    }

    // Get most recent completed session
    const session: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT * FROM sessions WHERE user_id = ? AND leave_time IS NOT NULL ORDER BY leave_time DESC LIMIT 1',
        [userId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    if (!session) {
      await interaction.editReply({
        content: '❌ No recent completed sessions found.',
      });
      return;
    }

    // Check if session is within the last 24 hours
    const sessionEndTime = new Date(session.leave_time);
    const now = new Date();
    const hoursSince = (now.getTime() - sessionEndTime.getTime()) / (1000 * 60 * 60);

    if (hoursSince > 24) {
      await interaction.editReply({
        content: '❌ Can only modify sessions within the last 24 hours.',
      });
      return;
    }

    // Calculate new end time
    const newEndTime = new Date(sessionEndTime);
    const [inputHours, inputMinutes] = timeInput.split(':').map(Number);
    newEndTime.setHours(inputHours, inputMinutes, 0, 0);

    // If new end time is in the future, adjust to previous day
    if (newEndTime > now) {
      newEndTime.setDate(newEndTime.getDate() - 1);
    }

    // Validate new end time
    const sessionStartTime = new Date(session.join_time);
    if (newEndTime <= sessionStartTime) {
      await interaction.editReply({
        content: '❌ New end time cannot be before or equal to the session start time.',
      });
      return;
    }

    if (newEndTime > now) {
      await interaction.editReply({
        content: '❌ New end time cannot be in the future.',
      });
      return;
    }

    // Calculate new duration
    const newDuration = Math.floor((newEndTime.getTime() - sessionStartTime.getTime()) / (1000 * 60));

    // Update session
    await new Promise<void>((resolve, reject) => {
      db.run(
        'UPDATE sessions SET leave_time = ?, duration_minutes = ? WHERE id = ?',
        [newEndTime.toISOString(), newDuration, session.id],
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });

    const oldDuration = session.duration_minutes || 0;
    const durationChange = newDuration - oldDuration;
    const changeSign = durationChange > 0 ? '+' : '';

    await interaction.editReply({
      content: `✅ Session #${session.id} end time adjusted by ${Math.floor((newEndTime.getTime() - sessionEndTime.getTime()) / (1000 * 60))} minutes.\n` +
               `**New session duration**: ${newDuration} minutes (${changeSign}${durationChange} minutes change).\n` +
               `**New end time:** <t:${Math.floor(newEndTime.getTime() / 1000)}:F>`
    });

    console.log(`📝 User ${userId} modified session #${session.id} to new end time ${newEndTime.toISOString()}`);
  } catch (error) {
    await logError(error as Error, 'Modify Session Command');
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: '❌ An error occurred while modifying the session.',
        ephemeral: true,
      });
    } else {
      await interaction.editReply({
        content: '❌ An error occurred while modifying the session.',
      });
    }
  }
}
