import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
} from 'discord.js';
import { completeSession, cancelSessionTimeout } from '../services/sessionService';
import { getActiveSession } from '../database/queries';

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
    if (!interaction.guildId) {
      await interaction.reply({
        content: '❌ This command can only be used in a server!',
        ephemeral: true,
      });
      return;
    }

    const userId = interaction.user.id;
    const userName = interaction.user.username;
    const reason = interaction.options.getString('reason');

    // Check if user has an active session
    const activeSession = await getActiveSession(userId);

    if (!activeSession) {
      await interaction.reply({
        content: '❌ You don\'t have an active focus session to stop.',
        ephemeral: true,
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

    await interaction.reply({
      content: `⏹️ Your focus session of **${durationText}** has been stopped and marked as unfinished.${reason ? `\n📝 Reason: ${reason}` : ''}`,
      ephemeral: false,
    });

  } catch (error) {
    console.error('Error executing stop command:', error);
    await interaction.reply({
      content: '❌ An error occurred while stopping your session.',
      ephemeral: true,
    });
  }
}
