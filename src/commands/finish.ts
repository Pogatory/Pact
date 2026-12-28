import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  AttachmentBuilder,
} from 'discord.js';
import { completeSession, cancelSessionTimeout } from '../services/sessionService';
import { getActiveSession } from '../database/queries';
import { getSessionPolicy } from '../utils/config';

export const data = new SlashCommandBuilder()
  .setName('finish')
  .setDescription('Mark your current focus session as finished')
  .addAttachmentOption(option =>
    option
      .setName('image')
      .setDescription('Screenshot or image of your completed work')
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

    // Check if user has an active session
    const activeSession = await getActiveSession(userId);

    if (!activeSession) {
      await interaction.editReply({
        content: '❌ You don\'t have an active focus session to finish.',
      });
      return;
    }

    const attachment = interaction.options.getAttachment('image');
    let imageUrl: string | undefined;

    if (attachment) {
      // Validate it's an image
      if (!attachment.contentType?.startsWith('image/')) {
        await interaction.editReply({
          content: '❌ Please upload a valid image file.',
        });
        return;
      }
      imageUrl = attachment.url;
    }

    // Cancel any pending timeouts
    cancelSessionTimeout(interaction.guildId, userId);

    // Complete the session
    await completeSession(
      interaction.client,
      interaction.guildId,
      userId,
      userName,
      'finished',
      imageUrl
    );

    const duration = Math.floor((Date.now() - new Date(activeSession.join_time).getTime()) / (1000 * 60));
    const hours = Math.floor(duration / 60);
    const minutes = duration % 60;
    const durationText = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
    const policy = getSessionPolicy();
    const discarded = duration < policy.minMinutes || duration > policy.maxMinutes;

    await interaction.editReply({
      content: discarded
        ? `🗑️ Your ${durationText} session was discarded because it was outside the tracked window (${policy.minMinutes}–${policy.maxMinutes} min) and is not counted in statistics.`
        : `✅ Great work! Your focus session of **${durationText}** has been marked as completed.${imageUrl ? '\n📸 Progress screenshot saved!' : ''}`,
    });

  } catch (error) {
    console.error('Error executing finish command:', error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: '❌ An error occurred while finishing your session.',
        ephemeral: true,
      });
    } else {
      await interaction.editReply({
        content: '❌ An error occurred while finishing your session.',
      });
    }
  }
}
