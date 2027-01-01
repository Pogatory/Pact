import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import { getDb } from '../database/db';
import { dbGet, dbRun } from '../database/helpers';
import { logSessionStart } from '../database/queries';
import { refreshBreakReminder } from '../services/sessionService';
import { requireEnvPhotoOnSessionStart } from '../services/prebuiltHabitService';
import { findTaskForNewSession } from '../utils/taskUtils';
import { isFeatureEnabled } from '../utils/featureFlags';
import { getInteractionDisplayName } from '../utils/userNames';

export const data = new SlashCommandBuilder()
  .setName('focus')
  .setDescription('Start a focus session without joining the voice channel (works from DMs when enabled)');

async function getActiveSession(userId: string) {
  return dbGet<any>(
    getDb(),
    'SELECT * FROM sessions WHERE user_id = ? AND leave_time IS NULL ORDER BY join_time DESC LIMIT 1',
    [userId]
  );
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const userId = interaction.user.id;
    const guildId = interaction.guildId ?? 'dm';
    const userName = getInteractionDisplayName(interaction);

    if (!(await isFeatureEnabled(userId, 'dmFocusEnabled'))) {
      await interaction.reply({
        content:
          'Manual focus sessions are disabled. Enable **DM focus sessions** in `/settings` → Feature Flags first ' +
          '(then join the focus voice channel or use `/focus`).',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply(interaction.guildId ? { flags: MessageFlags.Ephemeral } : ({} as any));

    if (await getActiveSession(userId)) {
      await interaction.editReply({ content: '❌ You already have an active session. Use the buttons on your session message to finish, break, or stop.' });
      return;
    }

    const sessionId = await logSessionStart(userId, userName);

    if (interaction.guildId) {
      const task = await findTaskForNewSession(interaction.guildId, userId);
      if (task) {
        await dbRun(
          getDb(),
          'UPDATE sessions SET task_id = ?, task_name = ?, task_start_time = ? WHERE id = ?',
          [task.id, task.name, task.startTime, sessionId]
        );
      }
      await refreshBreakReminder(interaction.client, interaction.guildId, userId);
    }
    await requireEnvPhotoOnSessionStart(interaction.client, guildId, userId);

    const session = await getActiveSession(userId);
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('▶️ Focus session started')
      .setDescription(`Session #${sessionId} is running. Use the buttons below (or \`/finish\`) to control it.`)
      .setTimestamp();
    if (session?.task_name) {
      embed.addFields({ name: '📋 Task', value: session.task_name });
    }
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`session_finish_${sessionId}`).setLabel('Finished').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`session_break_${sessionId}`).setLabel('Break').setEmoji('☕').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`session_stop_${sessionId}`).setLabel('Stop (Unfinished)').setEmoji('⏹️').setStyle(ButtonStyle.Secondary)
    );
    await interaction.editReply({ embeds: [embed], components: [row] });
  } catch (error) {
    console.error('Error in /focus command:', error);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: '❌ An error occurred while starting your focus session.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while starting your focus session.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
    }
  }
}
