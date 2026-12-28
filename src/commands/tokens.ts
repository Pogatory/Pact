import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  EmbedBuilder,
} from 'discord.js';
import { getDb } from '../database/db';
import { formatDateInTimeZone, getUserTimeZone } from '../utils/timezone';

export const data = new SlashCommandBuilder()
  .setName('tokens')
  .setDescription('View your token balance and submission history');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({
        content: '❌ This command can only be used in a server!',
        ephemeral: true,
      });
      return;
    }

    const userId = interaction.user.id;
    const guildId = interaction.guildId;
    const db = getDb();
    const timezone = await getUserTimeZone(userId, guildId);

    // Get token balance
    const tokenData: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT tokens FROM user_tokens WHERE user_id = ? AND guild_id = ?',
        [userId, guildId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    const tokens = tokenData?.tokens || 0;

    // Get submission stats
    const stats: any = await new Promise((resolve, reject) => {
      db.get(
        `SELECT 
          COUNT(*) as total_submissions,
          SUM(CASE WHEN is_late = 0 THEN 1 ELSE 0 END) as on_time_submissions,
          SUM(tokens_earned) as total_tokens_earned
         FROM habit_submissions
         WHERE user_id = ? AND guild_id = ?`,
        [userId, guildId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    // Get recent submissions
    const recentSubmissions: any[] = await new Promise((resolve, reject) => {
      db.all(
        `SELECT submission_time, tokens_earned, is_late
         FROM habit_submissions
         WHERE user_id = ? AND guild_id = ?
         ORDER BY submission_time DESC
         LIMIT 7`,
        [userId, guildId],
        (err, rows) => {
          if (err) reject(err);
          else resolve(rows);
        }
      );
    });

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('🪙 Token Balance')
      .setDescription(`<@${userId}>'s habit tracker stats`)
      .addFields(
        { name: '💰 Current Tokens', value: `**${tokens}** token${tokens !== 1 ? 's' : ''}`, inline: true },
        { name: '📊 Total Earned', value: `${stats?.total_tokens_earned || 0} tokens`, inline: true },
        { name: '📅 Total Submissions', value: `${stats?.total_submissions || 0}`, inline: true },
        { name: '✅ On Time', value: `${stats?.on_time_submissions || 0}`, inline: true },
        { name: '⚠️ Late', value: `${(stats?.total_submissions || 0) - (stats?.on_time_submissions || 0)}`, inline: true }
      )
      .setTimestamp();

    if (recentSubmissions.length > 0) {
      const historyText = recentSubmissions
        .map(sub => {
          const dateStr = formatDateInTimeZone(sub.submission_time, timezone, { month: 'short', day: 'numeric' });
          const lateIcon = sub.is_late ? '⚠️' : '✅';
          const tokenStr = sub.tokens_earned > 0 ? ` (+${sub.tokens_earned} 🪙)` : '';
          return `${lateIcon} ${dateStr}${tokenStr}`;
        })
        .join('\n');

      embed.addFields({
        name: '📜 Recent History',
        value: historyText,
        inline: false
      });
    }

    embed.addFields({
      name: 'ℹ️ Gacha Rates',
      value: '65% → 0 tokens\n25% → 1 token\n9.4% → 2 tokens\n0.6% → 10 tokens',
      inline: false
    });

    await interaction.reply({ embeds: [embed], ephemeral: false });

  } catch (error) {
    console.error('Error executing tokens command:', error);
    await interaction.reply({
      content: '❌ An error occurred while fetching your token balance.',
      ephemeral: true,
    });
  }
}
