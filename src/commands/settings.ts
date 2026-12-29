import {
  ChannelType,
  ChatInputCommandInteraction,
  SlashCommandBuilder,
} from 'discord.js';
import { getDb } from '../database/db';
import { dbGet, dbRun } from '../database/helpers';
import {
  formatDateInTimeZone,
  formatTimeInTimeZone,
  isValidTimeZone,
  normalizeHHMM,
  resolveTimeZone,
} from '../utils/timezone';

function describeNow(timezone: string): string {
  const now = new Date();
  const time = formatTimeInTimeZone(now, timezone);
  const date = formatDateInTimeZone(now, timezone, {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  return `${time} on ${date}`;
}

async function upsertTimezone(userId: string, guildId: string, timezone: string): Promise<void> {
  await dbRun(
    getDb(),
    `INSERT INTO user_settings (user_id, guild_id, timezone, updated_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       guild_id = excluded.guild_id,
       timezone = excluded.timezone,
       updated_at = datetime('now')`,
    [userId, guildId, timezone]
  );
}

export const data = new SlashCommandBuilder()
  .setName('settings')
  .setDescription('Manage your timezone, personal channel, and daily summary')
  .addSubcommand(sub =>
    sub
      .setName('timezone')
      .setDescription('Show or set your timezone (IANA name, e.g. America/New_York)')
      .addStringOption(opt =>
        opt.setName('timezone').setDescription('Timezone name (leave empty to show your current timezone)').setRequired(false)
      )
      .addBooleanOption(opt =>
        opt.setName('reset').setDescription('Reset your timezone to UTC').setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('channel')
      .setDescription('Set the channel for personal reminders, summaries, and notifications')
      .addChannelOption(opt =>
        opt
          .setName('channel')
          .setDescription('The text channel to use')
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('summary')
      .setDescription('Show or configure your daily focus summary')
      .addStringOption(opt =>
        opt.setName('time').setDescription('Summary time in 24h HH:MM, e.g. 18:00').setRequired(false)
      )
      .addStringOption(opt =>
        opt.setName('timezone').setDescription('Timezone for the summary (defaults to your /settings timezone)').setRequired(false)
      )
      .addBooleanOption(opt =>
        opt.setName('dm').setDescription('Send summaries in private DMs instead of your personal channel').setRequired(false)
      )
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
      return;
    }

    await interaction.deferReply({ ephemeral: true });
    const sub = interaction.options.getSubcommand();
    const db = getDb();
    const userId = interaction.user.id;
    const guildId = interaction.guildId;

    if (sub === 'timezone') {
      const reset = interaction.options.getBoolean('reset') ?? false;
      const timezoneRaw = interaction.options.getString('timezone');

      if (!reset && timezoneRaw === null) {
        const row = await dbGet<{ timezone?: string }>(
          db,
          'SELECT timezone FROM user_settings WHERE user_id = ?',
          [userId]
        );
        const tz = resolveTimeZone(row?.timezone);
        await interaction.editReply({
          content: `🌐 Your timezone: **${tz}**\n🕐 Your local time: ${describeNow(tz)}`,
        });
        return;
      }

      if (reset) {
        await upsertTimezone(userId, guildId, 'UTC');
        await interaction.editReply({
          content: `🔁 Timezone reset to **UTC**\n🕐 UTC time: ${describeNow('UTC')}`,
        });
        return;
      }

      const timezone = (timezoneRaw ?? '').trim();
      if (!isValidTimeZone(timezone)) {
        await interaction.editReply({
          content:
            '❌ Invalid timezone. Use an IANA timezone name such as `America/New_York`, `Europe/London`, `Asia/Tokyo`, or `UTC`.',
        });
        return;
      }

      await upsertTimezone(userId, guildId, timezone);
      await interaction.editReply({
        content:
          `✅ Timezone set to **${timezone}**\n🕐 Your local time: ${describeNow(timezone)}\n\n` +
          'Daily summaries and day-based statistics will now use this timezone.',
      });
      return;
    }

    if (sub === 'channel') {
      const channel = interaction.options.getChannel('channel', true);
      await dbRun(
        db,
        `INSERT INTO user_settings (user_id, guild_id, personal_channel_id, daily_summary_channel_id, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET
           guild_id = excluded.guild_id,
           personal_channel_id = excluded.personal_channel_id,
           daily_summary_channel_id = excluded.daily_summary_channel_id,
           updated_at = datetime('now')`,
        [userId, guildId, channel.id, channel.id]
      );

      await interaction.editReply({
        content: `✅ Your personal channel has been set to <#${channel.id}>.\n\nYou will receive reminders and notifications there.`,
      });
      console.log(`📱 User ${userId} set personal channel to ${channel.id}`);
      return;
    }

    if (sub === 'summary') {
      const settings = await dbGet<any>(
        db,
        'SELECT * FROM user_settings WHERE user_id = ?',
        [userId]
      );
      const rawTime = interaction.options.getString('time');
      const rawTimezone = interaction.options.getString('timezone');
      const dmOption = interaction.options.getBoolean('dm');

      if (rawTime === null && rawTimezone === null && dmOption === null) {
        const configuredTime = normalizeHHMM(settings?.daily_summary_time);
        const timezone = resolveTimeZone(settings?.timezone);
        const dmEnabled = Boolean(Number(settings?.dm_summary_enabled) || settings?.dm_summary_enabled === true);
        const channelId = settings?.personal_channel_id || settings?.daily_summary_channel_id;
        const delivery = dmEnabled
          ? 'private DMs'
          : channelId
            ? `channel <#${channelId}>`
            : 'not configured';
        await interaction.editReply({
          content: configuredTime
            ? `📊 **Daily Summary Settings**\n⏰ Time: ${configuredTime} (${timezone})\n📬 Delivery: ${delivery}`
            : '📊 Daily summary is not configured yet. Use `/settings summary time:<HH:MM>` to set it up.',
        });
        return;
      }

      let time = normalizeHHMM(settings?.daily_summary_time);
      if (rawTime !== null) {
        time = normalizeHHMM(rawTime);
        if (!time) {
          await interaction.editReply({
            content: '❌ Invalid time format. Please use 24-hour HH:MM (e.g. 18:00, 09:30).',
          });
          return;
        }
      }
      if (!time) {
        await interaction.editReply({
          content: '❌ Please provide a summary time, e.g. `time:18:00`.',
        });
        return;
      }

      let timezone = resolveTimeZone(settings?.timezone);
      if (rawTimezone !== null) {
        if (!isValidTimeZone(rawTimezone)) {
          await interaction.editReply({
            content: '❌ Invalid timezone. Examples: America/New_York, Europe/London, Asia/Tokyo, UTC',
          });
          return;
        }
        timezone = rawTimezone.trim();
      }

      const existingDm = Boolean(Number(settings?.dm_summary_enabled) || settings?.dm_summary_enabled === true);
      const dmEnabled = dmOption === null ? existingDm : dmOption;
      const personalChannelId = settings?.personal_channel_id || settings?.daily_summary_channel_id || null;

      if (!dmEnabled && !personalChannelId) {
        await interaction.editReply({
          content:
            '❌ Please set your personal channel first using `/settings channel`, or set `dm:true` to receive summaries in private messages.',
        });
        return;
      }

      await dbRun(
        db,
        `INSERT INTO user_settings
         (user_id, guild_id, daily_summary_time, daily_summary_channel_id, dm_summary_enabled, timezone, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET
           guild_id = excluded.guild_id,
           daily_summary_time = excluded.daily_summary_time,
           daily_summary_channel_id = excluded.daily_summary_channel_id,
           dm_summary_enabled = excluded.dm_summary_enabled,
           timezone = excluded.timezone,
           updated_at = datetime('now')`,
        [userId, guildId, time, personalChannelId, dmEnabled ? 1 : 0, timezone]
      );

      const delivery = dmEnabled
        ? '📬 Delivery: private DMs'
        : `📢 Channel: <#${personalChannelId}>`;

      await interaction.editReply({
        content:
          `✅ **Daily Summary Configured!**\n\n` +
          `⏰ Time: ${time} (${timezone})\n` +
          `${delivery}\n\n` +
          'You will receive a daily summary of your focus sessions, including:\n' +
          '• ✅ Completed tasks\n' +
          '• ❌ Missed tasks\n' +
          '• ⏹️ Unfinished tasks\n' +
          '• ⏱️ Total focus time\n' +
          '• ☕ Total break time\n' +
          '• 📅 Calendar changes',
      });

      console.log(`📊 Configured daily summary for ${interaction.user.username} at ${time} ${timezone}`);
      return;
    }

    await interaction.editReply({ content: 'Unknown settings subcommand.' });
  } catch (error) {
    console.error('Error in /settings command:', error);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: '❌ An error occurred while updating your settings.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while updating your settings.', ephemeral: true }).catch(() => undefined);
    }
  }
}
