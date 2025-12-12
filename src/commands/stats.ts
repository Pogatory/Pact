import {
  SlashCommandBuilder,
  EmbedBuilder,
  ChatInputCommandInteraction,
} from 'discord.js';
import { getUserStats, getRecentSessions } from '../database/queries';

export const data = new SlashCommandBuilder()
  .setName('stats')
  .setDescription('View your focus statistics and session history')
  .addUserOption(option =>
    option
      .setName('user')
      .setDescription('User to view stats for (defaults to yourself)')
      .setRequired(false)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const targetUser = interaction.options.getUser('user') || interaction.user;
    const userId = targetUser.id;

    const stats = await getUserStats(userId);
    const recentSessions = await getRecentSessions(userId, 5);

    if (!stats || stats.total_sessions === 0) {
      await interaction.reply({
        content: `${targetUser.username} has no recorded focus sessions yet.`,
        ephemeral: true,
      });
      return;
    }

    const totalHours = Math.floor(stats.total_minutes / 60);
    const remainingMinutes = stats.total_minutes % 60;
    const avgMinutes = Math.round(stats.avg_session_minutes || 0);
    const completionRate =
      stats.total_sessions > 0
        ? Math.round((stats.completed_sessions / stats.total_sessions) * 100)
        : 0;

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`📊 Focus Statistics for ${targetUser.username}`)
      .setThumbnail(targetUser.displayAvatarURL())
      .addFields(
        { name: '⏱️ Total Focus Time', value: `${totalHours}h ${remainingMinutes}m`, inline: true },
        { name: '📈 Total Sessions', value: `${stats.total_sessions}`, inline: true },
        { name: '⚡ Avg Session', value: `${avgMinutes} min`, inline: true },
        { name: '✅ Completion Rate', value: `${completionRate}%`, inline: true },
        { name: '🎯 Completed Tasks', value: `${stats.completed_sessions}`, inline: true },
        { name: '🔥 Active Streak', value: 'Coming soon!', inline: true }
      );

    if (recentSessions.length > 0) {
      const recentText = recentSessions
        .slice(0, 5)
        .map(session => {
          const date = new Date(session.join_time).toLocaleDateString();
          const duration = session.duration_minutes || 0;
          const status = session.completed ? '✅' : '⏸️';
          return `${status} ${date} - ${duration} min`;
        })
        .join('\n');

      embed.addFields({
        name: '📋 Recent Sessions',
        value: recentText || 'No recent sessions',
        inline: false,
      });
    }

    embed.setFooter({ text: 'Keep up the great work!' }).setTimestamp();

    await interaction.reply({ embeds: [embed] });
  } catch (error) {
    console.error('Error executing stats command:', error);
    await interaction.reply({
      content: '❌ An error occurred while fetching statistics.',
      ephemeral: true,
    });
  }
}
