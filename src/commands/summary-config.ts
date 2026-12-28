import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../database/db';
import { dbGet, dbRun } from '../database/helpers';
import { isValidTimeZone, normalizeHHMM, resolveTimeZone } from '../utils/timezone';

export const data = new SlashCommandBuilder()
  .setName('summary-config')
  .setDescription('Configure your daily focus summary')
  .addStringOption(option =>
    option.setName('time')
      .setDescription('Time to send summary (24h format, e.g., 18:00)')
      .setRequired(true))
  .addStringOption(option =>
    option.setName('timezone')
      .setDescription('Your timezone (defaults to the timezone set with /timezone)')
      .setRequired(false))
  .addBooleanOption(option =>
    option.setName('dm')
      .setDescription('Send summaries in private DMs instead of your personal channel')
      .setRequired(false));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
      return;
    }

    const rawTime = interaction.options.getString('time', true);
    const time = normalizeHHMM(rawTime);
    if (!time) {
      await interaction.reply({
        content: '❌ Invalid time format. Please use 24-hour format (e.g., 18:00, 09:30)',
        ephemeral: true,
      });
      return;
    }

    const db = getDb();
    const userId = interaction.user.id;
    const guildId = interaction.guildId;

    const userSettings = await dbGet<{
      personal_channel_id?: string;
      timezone?: string;
      dm_summary_enabled?: number | boolean;
    }>(
      db,
      'SELECT personal_channel_id, timezone, dm_summary_enabled FROM user_settings WHERE user_id = ? AND guild_id = ?',
      [userId, guildId]
    );

    const dmOption = interaction.options.getBoolean('dm');
    const existingDm = Boolean(Number(userSettings?.dm_summary_enabled) || userSettings?.dm_summary_enabled === true);
    const dmEnabled = dmOption === null ? existingDm : dmOption;

    if (!dmEnabled && !userSettings?.personal_channel_id) {
      await interaction.reply({
        content: '❌ Please set your personal channel first using `/personal-channel`, or set `dm:true` to receive summaries in private messages.',
        ephemeral: true,
      });
      return;
    }

    const providedTimezone = interaction.options.getString('timezone');
    if (providedTimezone && !isValidTimeZone(providedTimezone)) {
      await interaction.reply({
        content: '❌ Invalid timezone. Examples: America/New_York, Europe/London, Asia/Tokyo, UTC',
        ephemeral: true,
      });
      return;
    }

    // Preserve the timezone chosen with /timezone instead of silently
    // overwriting it with a hardcoded default.
    const timezone = providedTimezone
      ? providedTimezone.trim()
      : resolveTimeZone(userSettings?.timezone);

    await dbRun(
      db,
      `INSERT INTO user_settings (user_id, guild_id, daily_summary_time, daily_summary_channel_id, dm_summary_enabled, timezone, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         guild_id = excluded.guild_id,
         daily_summary_time = excluded.daily_summary_time,
         daily_summary_channel_id = excluded.daily_summary_channel_id,
         dm_summary_enabled = excluded.dm_summary_enabled,
         timezone = excluded.timezone,
         updated_at = datetime('now')`,
      [userId, guildId, time, userSettings?.personal_channel_id ?? null, dmEnabled ? 1 : 0, timezone]
    );

    const delivery = dmEnabled
      ? '📬 Delivery: private DMs'
      : `📢 Channel: <#${userSettings?.personal_channel_id}>`;

    await interaction.reply({
      content: `✅ **Daily Summary Configured!**\n\n` +
        `⏰ Time: ${time} (${timezone})\n` +
        `${delivery}\n\n` +
        `You'll receive a daily summary of your focus sessions, including:\n` +
        `• ✅ Completed tasks\n` +
        `• ❌ Missed tasks\n` +
        `• ⏹️ Unfinished tasks\n` +
        `• ⏱️ Total focus time\n` +
        `• ☕ Total break time\n` +
        `• 📅 Calendar changes`,
      ephemeral: false,
    });

    console.log(`📊 Configured daily summary for ${interaction.user.username} at ${time} ${timezone}`);
  } catch (error) {
    console.error('Error in /summary-config command:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: '❌ An error occurred while configuring your summary.', ephemeral: true }).catch(() => undefined);
    } else {
      await interaction.reply({
        content: '❌ An error occurred while configuring your summary.',
        ephemeral: true,
      });
    }
  }
}
