import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../database/db';
import { dbGet, dbRun } from '../database/helpers';
import {
  formatDateInTimeZone,
  formatTimeInTimeZone,
  isValidTimeZone,
  resolveTimeZone,
} from '../utils/timezone';

export const data = new SlashCommandBuilder()
  .setName('timezone')
  .setDescription('Manage your personal timezone for the bot')
  .addSubcommand(sub =>
    sub.setName('set')
      .setDescription('Set your timezone (IANA name, e.g. America/New_York, Europe/London)')
      .addStringOption(opt =>
        opt.setName('timezone').setDescription('Timezone name (e.g. America/New_York)').setRequired(true)))
  .addSubcommand(sub =>
    sub.setName('get')
      .setDescription('Show your current timezone'))
  .addSubcommand(sub =>
    sub.setName('reset')
      .setDescription('Reset your timezone to UTC'));

function describeNow(timezone: string): string {
  const now = new Date();
  const time = formatTimeInTimeZone(now, timezone);
  const date = formatDateInTimeZone(now, timezone, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
  return `${time} on ${date}`;
}

async function upsertTimezone(userId: string, guildId: string, timezone: string): Promise<void> {
  const db = getDb();
  await dbRun(
    db,
    `INSERT INTO user_settings (user_id, guild_id, timezone, updated_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       guild_id = excluded.guild_id,
       timezone = excluded.timezone,
       updated_at = datetime('now')`,
    [userId, guildId, timezone]
  );
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const db = getDb();
    const userId = interaction.user.id;
    const guildId = interaction.guildId;

    if (sub === 'set') {
      const timezone = interaction.options.getString('timezone', true).trim();

      if (!isValidTimeZone(timezone)) {
        await interaction.reply({
          content: '❌ Invalid timezone. Use an IANA timezone name such as `America/New_York`, `Europe/London`, `Asia/Tokyo`, or `UTC`.',
          ephemeral: true,
        });
        return;
      }

      await upsertTimezone(userId, guildId, timezone);

      await interaction.reply({
        content: `✅ Timezone set to **${timezone}**\n🕐 Your local time: ${describeNow(timezone)}\n\nDaily summaries and day-based statistics will now use this timezone.`,
        ephemeral: true,
      });
      return;
    }

    if (sub === 'get') {
      const row = await dbGet<{ timezone?: string }>(
        db,
        'SELECT timezone FROM user_settings WHERE user_id = ? AND guild_id = ?',
        [userId, guildId]
      );
      const tz = resolveTimeZone(row?.timezone);
      await interaction.reply({
        content: `🌐 Your timezone: **${tz}**\n🕐 Your local time: ${describeNow(tz)}`,
        ephemeral: true,
      });
      return;
    }

    if (sub === 'reset') {
      await upsertTimezone(userId, guildId, 'UTC');
      await interaction.reply({
        content: `🔁 Timezone reset to **UTC**\n🕐 UTC time: ${describeNow('UTC')}`,
        ephemeral: true,
      });
      return;
    }

    await interaction.reply({ content: '❌ Unknown subcommand.', ephemeral: true });
  } catch (error) {
    console.error('Error in /timezone command:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: '❌ An error occurred while handling timezone.', ephemeral: true }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while handling timezone.', ephemeral: true });
    }
  }
}
