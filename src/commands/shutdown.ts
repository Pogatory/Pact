import { ChatInputCommandInteraction, PermissionFlagsBits, SlashCommandBuilder, MessageFlags } from 'discord.js';
import { shutdownGracefully } from '../utils/lifecycle';

export const data = new SlashCommandBuilder()
  .setName('shutdown')
  .setDescription('Gracefully shut down the bot')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.reply({ content: '🛑 Shutting down bot... Goodbye! 👋', flags: MessageFlags.Ephemeral });
  console.log(`🛑 Shutdown command issued by ${interaction.user.tag}`);
  setTimeout(() => void shutdownGracefully('shutdown command'), 1000);
}
