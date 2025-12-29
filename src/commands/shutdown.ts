import { CommandInteraction, SlashCommandBuilder, PermissionFlagsBits } from 'discord.js';
import { logError } from '../utils/errorLogger';

export const data = new SlashCommandBuilder()
  .setName('shutdown')
  .setDescription('Gracefully shutdown the bot (Admin only)')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction: CommandInteraction): Promise<void> {
  try {
    await interaction.reply({
      content: '🛑 Shutting down bot... Goodbye! 👋',
      ephemeral: true,
    });

    console.log(`🛑 Shutdown command issued by ${interaction.user.tag}`);
    
    // Give time for the reply to send
    setTimeout(() => {
      process.exit(0);
    }, 1000);
  } catch (error) {
    await logError(error as Error, 'Shutdown Command');
    if (!interaction.replied) {
      await interaction.reply({
        content: '❌ An error occurred while shutting down.',
        ephemeral: true,
      });
    }
  }
}
