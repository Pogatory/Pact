import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import { getDb } from '../database/db';
import { dbGet, dbRun } from '../database/helpers';
import { logSessionStart } from '../database/queries';
import { completeSession, refreshBreakReminder } from '../services/sessionService';
import { requireEnvPhotoOnSessionStart } from '../services/prebuiltHabitService';
import { findTaskForNewSession } from '../utils/taskUtils';
import { isFeatureEnabled } from '../utils/featureFlags';
import { getInteractionDisplayName } from '../utils/userNames';

export const data = new SlashCommandBuilder()
  .setName('focus')
  .setDescription('Start and control a focus session, including from DMs')
  .addSubcommand(sub => sub.setName('start').setDescription('Start a focus session'))
  .addSubcommand(sub => sub.setName('break').setDescription('Take a break from the active session'))
  .addSubcommand(sub => sub.setName('finish').setDescription('Finish the active session as completed'))
  .addSubcommand(sub => sub.setName('stop').setDescription('Stop the active session as unfinished'));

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
    const sub = interaction.options.getSubcommand();

    if (!(await isFeatureEnabled(userId, 'dmFocusEnabled'))) {
      await interaction.reply({
        content: 'DM focus sessions are disabled. Enable **DM focus sessions** in `/settings` feature flags first.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: interaction.guildId ? MessageFlags.Ephemeral : undefined } as any);

    if (sub === 'start') {
      if (await getActiveSession(userId)) {
        await interaction.editReply({ content: '❌ You already have an active session. Use `/focus break`, `/focus finish`, or `/focus stop`.' });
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
        .setDescription(`Session #${sessionId} is running. Use the buttons or \`/focus\` to control it.`)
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
      return;
    }

    const session = await getActiveSession(userId);
    if (!session) {
      await interaction.editReply({ content: '❌ No active session found. Start one with `/focus start`.' });
      return;
    }

    if (sub === 'finish' || sub === 'stop') {
      const result = await completeSession(interaction.client, guildId, userId, userName, sub === 'finish' ? 'finished' : 'stopped');
      const duration = result ? ` (${result.durationMinutes}m)` : '';
      await interaction.editReply({
        content:
          (sub === 'finish' ? `✅ Session marked as completed${duration}!` : `⏹️ Session marked as stopped (unfinished)${duration}.`) +
          (result?.discardedNote ? `\n${result.discardedNote}` : ''),
      });
      return;
    }

    if (sub === 'break') {
      const lastBreak = await dbGet<{ end_time?: string }>(
        getDb(),
        'SELECT end_time FROM breaks WHERE user_id = ? AND start_time > ? AND end_time IS NOT NULL ORDER BY start_time DESC LIMIT 1',
        [userId, session.join_time]
      );
      const focusStartTime = lastBreak?.end_time ? new Date(lastBreak.end_time) : new Date(session.join_time);
      const focusDuration = Math.max(0, Math.floor((Date.now() - focusStartTime.getTime()) / (1000 * 60)));
      const shortBreak = Math.max(1, Math.floor(focusDuration * 0.2));
      const longBreak = Math.max(2, Math.floor(focusDuration * 0.6));

      const options: Array<{ label: string; description: string; value: string }> = [
        { label: `Short Break (${shortBreak} min)`, description: '20% of your focus time (Flowmodoro)', value: `short_${shortBreak}` },
      ];
      if (longBreak !== shortBreak) {
        options.push({ label: `Long Break (${longBreak} min)`, description: '60% of your focus time (Flowmodoro)', value: `long_${longBreak}` });
      }
      options.push({ label: 'Custom Duration', description: 'Choose your own break time', value: 'custom' });

      const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId('break_duration').setPlaceholder('Select break duration').addOptions(options)
      );
      await interaction.editReply({ content: `☕ Choose your break duration (focused ${focusDuration} minutes):`, components: [row] });
    }
  } catch (error) {
    console.error('Error in /focus command:', error);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: '❌ An error occurred while handling your focus session.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while handling your focus session.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
    }
  }
}
