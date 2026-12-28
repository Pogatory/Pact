import { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import { getDb } from '../database/db';
import { dbGet, dbRun } from '../database/helpers';
import { logError } from '../utils/errorLogger';
import {
  addDaysToDateKey,
  getDateKeyInTimeZone,
  getUserTimeZone,
  zonedDateTimeToUtcForDateKey,
} from '../utils/timezone';

export const data = new SlashCommandBuilder()
  .setName('modify-session')
  .setDescription('Modify the end time of your most recent session')
  .addStringOption(option =>
    option
      .setName('time')
      .setDescription('New end time (HH:MM 24h) in your /timezone timezone (default UTC)')
      .setRequired(true)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await interaction.deferReply({ ephemeral: true });

    if (!interaction.guildId) {
      await interaction.editReply({ content: '❌ This command can only be used in a server.' });
      return;
    }

    const userId = interaction.user.id;
    const timeInput = interaction.options.getString('time', true).trim();
    const db = getDb();

    const match = timeInput.match(/^(\d{1,2}):(\d{2})$/);
    if (!match) {
      await interaction.editReply({
        content: '❌ Time format is invalid. Please use HH:MM format (e.g. 14:30).',
      });
      return;
    }

    const inputHours = parseInt(match[1], 10);
    const inputMinutes = parseInt(match[2], 10);
    if (inputHours > 23 || inputMinutes > 59) {
      await interaction.editReply({
        content: '❌ Time is out of range. Use 00:00–23:59.',
      });
      return;
    }

    const session = await dbGet<any>(
      db,
      'SELECT * FROM sessions WHERE user_id = ? AND leave_time IS NOT NULL ORDER BY leave_time DESC LIMIT 1',
      [userId]
    );

    if (!session) {
      await interaction.editReply({ content: '❌ No recent completed sessions found.' });
      return;
    }

    const sessionEndTime = new Date(session.leave_time);
    const sessionStartTime = new Date(session.join_time);
    const now = new Date();
    const hoursSince = (now.getTime() - sessionEndTime.getTime()) / (1000 * 60 * 60);

    if (hoursSince > 24) {
      await interaction.editReply({ content: '❌ Can only modify sessions within the last 24 hours.' });
      return;
    }

    // Interpret the entered HH:MM in the user's timezone, on the local day the
    // session ended. If that would be in the future, use the previous day.
    const timezone = await getUserTimeZone(userId, interaction.guildId);
    const endDateKey = getDateKeyInTimeZone(sessionEndTime, timezone);
    let candidateDateKey = endDateKey;
    let newEndTime = zonedDateTimeToUtcForDateKey(candidateDateKey, inputHours, inputMinutes, timezone);

    if (newEndTime.getTime() > now.getTime()) {
      candidateDateKey = addDaysToDateKey(candidateDateKey, -1);
      newEndTime = zonedDateTimeToUtcForDateKey(candidateDateKey, inputHours, inputMinutes, timezone);
    }

    if (newEndTime.getTime() <= sessionStartTime.getTime()) {
      await interaction.editReply({
        content: '❌ New end time cannot be before or equal to the session start time.',
      });
      return;
    }

    if (newEndTime.getTime() > now.getTime()) {
      await interaction.editReply({ content: '❌ New end time cannot be in the future.' });
      return;
    }

    const newDuration = Math.floor((newEndTime.getTime() - sessionStartTime.getTime()) / (1000 * 60));

    await dbRun(
      db,
      'UPDATE sessions SET leave_time = ?, duration_minutes = ? WHERE id = ?',
      [newEndTime.toISOString(), newDuration, session.id]
    );

    const oldDuration = session.duration_minutes || 0;
    const durationChange = newDuration - oldDuration;
    const changeSign = durationChange > 0 ? '+' : '';

    await interaction.editReply({
      content: `✅ Session #${session.id} end time adjusted by ${Math.floor((newEndTime.getTime() - sessionEndTime.getTime()) / (1000 * 60))} minutes.\n` +
               `**New session duration**: ${newDuration} minutes (${changeSign}${durationChange} minutes change).\n` +
               `**New end time:** <t:${Math.floor(newEndTime.getTime() / 1000)}:F> (${timezone})`,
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
