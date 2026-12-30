import { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import { handleTask } from '../services/sessionView';
import { logError } from '../utils/errorLogger';

export const data = new SlashCommandBuilder()
  .setName('link')
  .setDescription('Link your active session to a calendar task from today');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
      return;
    }
    await handleTask(interaction, interaction.guildId, interaction.user.id);
  } catch (error) {
    console.error('Error in /link command:', error);
    await logError(error instanceof Error ? error : new Error(String(error)), 'Link Command', false);
    if (interaction.replied || interaction.deferred) {
      await interaction.editReply({ content: '❌ An error occurred while linking your task.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while linking your task.', ephemeral: true }).catch(() => undefined);
    }
  }
}
