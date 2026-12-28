import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
} from 'discord.js';
import { completeSession, cancelSessionTimeout } from '../services/sessionService';
import { getActiveSession } from '../database/queries';
import { getSessionPolicy } from '../utils/config';

export const data = new SlashCommandBuilder()
  .setName('stop')
  .setDescription('Mark your current focus session as stopped (unfinished task)')
  .addStringOption(option =>
    option
      .setName('reason')
      .setDescription('Why are you stopping? (optional)')
      .setRequired(false)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    // Defer reply immediately to prevent timeout
    await interaction.deferReply({ ephemeral: false });

    if (!interaction.guildId) {
      await interaction.editReply({
        content: '❌ This command can only be used in a server!',
      });
      return;
    }

    const userId = interaction.user.id;
    const userName = interaction.user.username;
    const reason = interaction.options.getString('reason');

    // Check if user has an active session
    const activeSession = await getActiveSession(userId);

    if (!activeSession) {
      await interaction.editReply({
        content: '❌ You don\'t have an active focus session to stop.',
      });
      return;
    }

    // Cancel any pending timeouts
    cancelSessionTimeout(interaction.guildId, userId);

    // Complete the session as stopped
    await completeSession(
      interaction.client,
      interaction.guildId,
      userId,
      userName,
      'stopped'
    );

    const duration = Math.floor((Date.now() - new Date(activeSession.join_time).getTime()) / (1000 * 60));
    const hours = Math.floor(duration / 60);
    const minutes = duration % 60;
    const durationText = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
    const policy = getSessionPolicy();
    const discarded = duration < policy.minMinutes || duration > policy.maxMinutes;

    await interaction.editReply({
      content: discarded
        ? `🗑️ Your ${durationText} session was discarded because it was outside the tracked window (${policy.minMinutes}–${policy.maxMinutes} min) and is not counted in statistics.${reason ? `\n📝 Reason: ${reason}` : ''}`
        : `⏹️ Your focus session of **${durationText}** has been stopped and marked as unfinished.${reason ? `\n📝 Reason: ${reason}` : ''}`,
    });

  } catch (error) {
    console.error('Error executing stop command:', error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: '❌ An error occurred while stopping your session.',
        ephemeral: true,
      });
    } else {
      await interaction.editReply({
        content: '❌ An error occurred while stopping your session.',
      });
    }
  }
}
