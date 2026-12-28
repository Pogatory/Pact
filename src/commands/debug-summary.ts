import { SlashCommandBuilder, ChatInputCommandInteraction, TextChannel } from 'discord.js';
import { getDb } from '../database/db';
import { dbGet } from '../database/helpers';
import { buildDailySummaryMessage } from '../services/summaryService';

export const data = new SlashCommandBuilder()
  .setName('debug-summary')
  .setDescription('Manually trigger daily summary for testing')
  .addUserOption(option =>
    option
      .setName('user')
      .setDescription('User to generate summary for (leave empty for yourself)')
      .setRequired(false)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await interaction.deferReply({ ephemeral: true });

    if (!interaction.guildId) {
      await interaction.editReply({ content: '❌ This command can only be used in a server.' });
      return;
    }

    const targetUser = interaction.options.getUser('user') || interaction.user;
    const userId = targetUser.id;
    const guildId = interaction.guildId;

    const userSettings = await dbGet<any>(
      getDb(),
      'SELECT * FROM user_settings WHERE user_id = ? AND guild_id = ?',
      [userId, guildId]
    );

    const dmEnabled = Boolean(
      Number(userSettings?.dm_summary_enabled) || userSettings?.dm_summary_enabled === true
    );

    if (!userSettings || (!userSettings.daily_summary_channel_id && !dmEnabled)) {
      await interaction.editReply({
        content: `❌ User <@${userId}> has not configured daily summaries yet.`,
      });
      return;
    }

    const message = await buildDailySummaryMessage(userSettings, { debug: true });
    const debugContent = `<@${userId}> (Debug summary requested by <@${interaction.user.id}>)`;

    if (dmEnabled) {
      try {
        const user = await interaction.client.users.fetch(userId);
        await user.send({ content: debugContent, embeds: message.embeds, files: message.files });
        await interaction.editReply({
          content: `✅ Debug summary sent via DM for <@${userId}>`,
        });
        console.log(`🐛 Debug summary sent via DM for ${userId} by ${interaction.user.id}`);
        return;
      } catch (dmError) {
        console.error(`Failed to DM debug summary to ${userId}:`, dmError);
        if (!userSettings.daily_summary_channel_id) {
          await interaction.editReply({
            content: `❌ Could not DM <@${userId}>. They may have DMs disabled.`,
          });
          return;
        }
      }
    }

    const guild = interaction.guild;
    if (!guild) return;

    let channel = guild.channels.cache.get(userSettings.daily_summary_channel_id);
    if (!channel) {
      try {
        const fetched = await guild.channels.fetch(userSettings.daily_summary_channel_id);
        channel = fetched ?? undefined;
      } catch {
        channel = undefined;
      }
    }

    if (!channel || !channel.isTextBased() || !('send' in channel)) {
      await interaction.editReply({ content: '❌ Could not find the configured summary channel.' });
      return;
    }

    await (channel as TextChannel).send({
      content: debugContent,
      embeds: message.embeds,
      files: message.files,
    });

    await interaction.editReply({
      content: `✅ Debug summary sent to <#${channel.id}> for <@${userId}>`,
    });

    console.log(`🐛 Debug summary sent for ${userId} by ${interaction.user.id}`);
  } catch (error) {
    console.error('Error executing debug-summary command:', error);

    if (interaction.deferred) {
      await interaction.editReply({
        content: '❌ An error occurred while generating the debug summary.',
      });
    } else {
      await interaction.reply({
        content: '❌ An error occurred while generating the debug summary.',
        ephemeral: true,
      });
    }
  }
}
