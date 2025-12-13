import { CommandInteraction, SlashCommandBuilder, ChannelType, ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../database/db';

export const data = new SlashCommandBuilder()
  .setName('summary-config')
  .setDescription('Configure your daily focus summary')
  .addStringOption(option =>
    option.setName('time')
      .setDescription('Time to send summary (24h format, e.g., 18:00)')
      .setRequired(true))
  .addChannelOption(option =>
    option.setName('channel')
      .setDescription('Channel to send summary to')
      .setRequired(true)
      .addChannelTypes(ChannelType.GuildText))
  .addStringOption(option =>
    option.setName('timezone')
      .setDescription('Your timezone (e.g., America/New_York, Europe/London)')
      .setRequired(false));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
      return;
    }

    const time = interaction.options.getString('time', true);
    const channel = interaction.options.getChannel('channel', true);
    const timezone = interaction.options.getString('timezone') || 'UTC';

    if (!channel || !('send' in channel)) {
      await interaction.reply({ content: '❌ Invalid channel selected.', ephemeral: true });
      return;
    }

    // Validate time format (HH:MM)
    const timeRegex = /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/;
    if (!timeRegex.test(time)) {
      await interaction.reply({
        content: '❌ Invalid time format. Please use 24-hour format (e.g., 18:00, 09:30)',
        ephemeral: true,
      });
      return;
    }

    // Validate timezone (basic check)
    try {
      const testDate = new Date().toLocaleString('en-US', { timeZone: timezone });
    } catch (error) {
      await interaction.reply({
        content: '❌ Invalid timezone. Examples: America/New_York, Europe/London, Asia/Tokyo, UTC',
        ephemeral: true,
      });
      return;
    }

    const db = getDb();
    const userId = interaction.user.id;
    const guildId = interaction.guildId;

    // Insert or update user settings
    await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO user_settings (user_id, guild_id, daily_summary_time, daily_summary_channel_id, timezone, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET
           guild_id = excluded.guild_id,
           daily_summary_time = excluded.daily_summary_time,
           daily_summary_channel_id = excluded.daily_summary_channel_id,
           timezone = excluded.timezone,
           updated_at = datetime('now')`,
        [userId, guildId, time, channel.id, timezone],
        (err) => {
          if (err) reject(err);
          else resolve(null);
        }
      );
    });

    await interaction.reply({
      content: `✅ **Daily Summary Configured!**\n\n` +
        `⏰ Time: ${time} (${timezone})\n` +
        `📢 Channel: <#${channel.id}>\n\n` +
        `You'll receive a daily summary of your focus sessions, including:\n` +
        `• ✅ Completed tasks\n` +
        `• ❌ Missed tasks\n` +
        `• ⏹️ Unfinished tasks\n` +
        `• ⏱️ Total focus time\n` +
        `• ☕ Total break time`,
      ephemeral: false,
    });

    console.log(`📊 Configured daily summary for ${interaction.user.username} at ${time} ${timezone}`);
  } catch (error) {
    console.error('Error in /summary-config command:', error);
    await interaction.reply({
      content: '❌ An error occurred while configuring your summary.',
      ephemeral: true,
    });
  }
}
