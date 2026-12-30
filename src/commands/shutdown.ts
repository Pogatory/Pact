import { ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

export const data = new SlashCommandBuilder()
  .setName('shutdown')
  .setDescription('Gracefully shut down the bot')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.reply({ content: '🛑 Shutting down bot... Goodbye! 👋', ephemeral: true });
  console.log(`🛑 Shutdown command issued by ${interaction.user.tag}`);
  setTimeout(() => process.exit(0), 1000);
}
