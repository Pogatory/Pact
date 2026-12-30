import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ButtonInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  SlashCommandBuilder,
} from 'discord.js';
import { getDb } from '../database/db';
import { dbAll } from '../database/helpers';
import { getAccountabilitySettings, isLockdownActive } from '../services/accountabilityService';
import { getUserTasks } from '../services/taskService';
import { isLateForTaskGroup } from '../utils/lateDetection';
import { formatNoteDateTime } from '../utils/timeParsing';
import {
  formatDateInTimeZone,
  formatTimeInTimeZone,
  getDayBoundsInTimeZone,
  getUserTimeZone,
  resolveTimeZone,
} from '../utils/timezone';

const PAGE_COUNT = 3;

export const data = new SlashCommandBuilder()
  .setName('status')
  .setDescription('Multipage overview: today\'s progress, accountability & lockdown, server info')
  .addUserOption(option =>
    option.setName('user').setDescription('User whose progress to show (defaults to yourself)').setRequired(false)
  );

async function buildProgressPage(userId: string, guildId: string): Promise<EmbedBuilder> {
  const db = getDb();
  const settings = await dbAll<any>(db, 'SELECT timezone FROM user_settings WHERE user_id = ?', [userId]);
  const timezone = resolveTimeZone(settings[0]?.timezone);
  const { start, end } = getDayBoundsInTimeZone(new Date(), timezone);

  const sessions = await dbAll<any>(
    db,
    `SELECT * FROM sessions WHERE user_id = ? AND datetime(join_time) >= datetime(?) AND datetime(join_time) < datetime(?) ORDER BY join_time ASC`,
    [userId, start.toISOString(), end.toISOString()]
  );
  const breaks = await dbAll<any>(
    db,
    `SELECT * FROM breaks WHERE user_id = ? AND datetime(start_time) >= datetime(?) AND datetime(start_time) < datetime(?)`,
    [userId, start.toISOString(), end.toISOString()]
  );

  const totalFocus = sessions.reduce((sum, s) => {
    if (s.duration_minutes) return sum + Number(s.duration_minutes);
    if (s.leave_time) return sum + Math.floor((new Date(s.leave_time).getTime() - new Date(s.join_time).getTime()) / 60000);
    return sum;
  }, 0);
  const totalBreak = breaks.reduce((sum, b) => sum + Number(b.break_duration_minutes || 0), 0);

  const tasks = await getUserTasks(guildId, userId, start, end).catch(() => []);
  const taskMap = new Map<string, { name: string; start?: Date; sessions: any[]; duration: number; completed: boolean; late: boolean; instances: Array<{ id: string; start: Date }> }>();
  for (const session of sessions) {
    const key = session.task_id ? `${session.task_id}_${session.task_name || 'unnamed'}` : 'no_task';
    if (!taskMap.has(key)) {
      taskMap.set(key, {
        name: session.task_name || 'General Focus',
        start: session.task_start_time ? new Date(session.task_start_time) : undefined,
        sessions: [],
        duration: 0,
        completed: false,
        late: false,
        instances: [],
      });
    }
    const item = taskMap.get(key)!;
    item.sessions.push(session);
    if (session.task_id && session.task_start_time && !item.instances.some(i => i.id === session.task_id)) {
      item.instances.push({ id: session.task_id, start: new Date(session.task_start_time) });
    }
    item.duration += session.duration_minutes || (session.leave_time
      ? Math.floor((new Date(session.leave_time).getTime() - new Date(session.join_time).getTime()) / 60000)
      : 0);
    if (session.completion_type === 'finished') item.completed = true;
  }
  for (const item of taskMap.values()) {
    if (item.instances.length > 0) item.late = isLateForTaskGroup(item.sessions, item.instances, new Date());
  }

  const now = new Date();
  const missed = tasks.filter(task => {
    if (task.start.getTime() > now.getTime()) return false;
    return !Array.from(taskMap.values()).some(t => t.name === task.name || sessions.some(s => s.task_id === task.id));
  });

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle("📊 Today's Focus Progress")
    .setDescription(`Progress report for <@${userId}> • ${timezone}`)
    .addFields(
      { name: '⏱️ Focus Time', value: `${totalFocus} min`, inline: true },
      { name: '☕ Break Time', value: `${totalBreak} min`, inline: true },
      { name: '🗓️ Tasks', value: `${tasks.length} scheduled • ${missed.length} missed`, inline: true }
    );

  const lines: string[] = [];
  for (const item of taskMap.values()) {
    const emoji = item.completed ? (item.late ? '⚠️' : '✅') : '⏳';
    const timeText = item.start ? formatTimeInTimeZone(item.start, timezone) : '—';
    lines.push(`${emoji} **${item.name}** (${timeText}) — ${item.duration} min${item.late ? ' • late' : ''}`);
  }
  for (const task of missed) {
    lines.push(`❌ **${task.name}** (${formatTimeInTimeZone(task.start, timezone)}) — missed`);
  }
  embed.addFields({
    name: 'Tasks & Sessions',
    value: lines.length ? lines.join('\n').slice(0, 1024) : 'No focus activity or tasks tracked today.',
  });
  return embed;
}

async function buildAccountabilityPage(userId: string, guildId: string): Promise<EmbedBuilder> {
  const db = getDb();
  const timezone = await getUserTimeZone(userId, guildId);
  const settings = await getAccountabilitySettings(userId, guildId);
  const links = await dbAll<any>(
    db,
    `SELECT * FROM accountability_links WHERE (user_id = ? OR partner_user_id = ?) AND status IN ('pending', 'accepted')`,
    [userId, userId]
  );
  const accepted = new Set<string>();
  const incoming: string[] = [];
  const outgoing: string[] = [];
  for (const link of links) {
    if (link.status === 'accepted') {
      accepted.add(link.user_id === userId ? link.partner_user_id : link.user_id);
    } else if (link.status === 'pending') {
      if (link.partner_user_id === userId) incoming.push(link.user_id);
      else outgoing.push(link.partner_user_id);
    }
  }
  const lockdownActive = settings ? isLockdownActive(settings) : false;
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🤝 Accountability, Lockdown & Invites')
    .setDescription(
      'Manage partners with `/accountability invite|remove|config|status`.\n' +
      'Start/stop strict mode with `/lockdown start|stop|status`.'
    )
    .addFields(
      {
        name: 'Partners',
        value: accepted.size ? Array.from(accepted).map(id => `<@${id}>`).join(', ') : 'None',
      },
      {
        name: 'Pending',
        value: [
          incoming.length ? `Incoming: ${incoming.map(id => `<@${id}>`).join(', ')}` : null,
          outgoing.length ? `Outgoing: ${outgoing.map(id => `<@${id}>`).join(', ')}` : null,
        ].filter(Boolean).join('\n') || 'None',
      },
      {
        name: 'Settings',
        value: settings
          ? [
              `Enabled: ${settings.enabled ? 'yes' : 'no'}`,
              `Completion target: ${settings.completionThreshold}%`,
              `Start grace: ${settings.startGraceMinutes} min`,
              `Daily check: ${settings.dailyCheckTime} (${timezone})`,
              `Alerts: not-started ${settings.notStartedEnabled ? 'on' : 'off'} • completion ${settings.completionRateEnabled ? 'on' : 'off'} • habits ${settings.habitMissedEnabled ? 'on' : 'off'}`,
            ].join('\n')
          : 'Not configured yet — use `/accountability config` or invite a partner.',
      },
      {
        name: 'Lockdown',
        value: lockdownActive && settings?.lockdownUntil
          ? `Active until ${formatNoteDateTime(settings.lockdownUntil, timezone)}`
          : 'Off',
      }
    )
    .setTimestamp();
  return embed;
}

async function buildServerPage(interaction: ChatInputCommandInteraction | ButtonInteraction): Promise<EmbedBuilder> {
  const guild = interaction.guild!;
  const owner = await guild.fetchOwner().catch(() => null);
  const permissions = interaction.appPermissions
    ? interaction.appPermissions.toArray().slice(0, 25).join(', ') || 'none'
    : 'unknown';
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🖥️ Server Information')
    .setDescription(`Information for **${guild.name}**`)
    .addFields(
      { name: 'Server ID', value: guild.id, inline: true },
      { name: 'Owner', value: owner ? `<@${owner.id}>` : 'unknown', inline: true },
      { name: 'Members', value: String(guild.memberCount ?? guild.members.cache.size), inline: true },
      { name: 'Channels', value: String(guild.channels.cache.size), inline: true },
      { name: 'Roles', value: String(guild.roles.cache.size), inline: true },
      {
        name: 'Created',
        value: formatDateInTimeZone(guild.createdAt, 'UTC', { year: 'numeric', month: 'short', day: 'numeric' }),
        inline: true,
      },
      { name: 'Bot permissions in this channel', value: permissions.slice(0, 1024), inline: false }
    )
    .setTimestamp();
}

export async function buildStatusPage(
  interaction: ChatInputCommandInteraction | ButtonInteraction,
  targetId: string,
  page: number
): Promise<{ embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] }> {
  const guildId = interaction.guildId!;
  const safePage = ((page % PAGE_COUNT) + PAGE_COUNT) % PAGE_COUNT;
  const embed = safePage === 0
    ? await buildProgressPage(targetId, guildId)
    : safePage === 1
      ? await buildAccountabilityPage(targetId, guildId)
      : await buildServerPage(interaction);
  embed.setFooter({ text: `Page ${safePage + 1} / ${PAGE_COUNT} • /status` });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`status_page:${targetId}:${(safePage - 1 + PAGE_COUNT) % PAGE_COUNT}`)
      .setLabel('Previous')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`status_page:${targetId}:${(safePage + 1) % PAGE_COUNT}`)
      .setLabel('Next')
      .setStyle(ButtonStyle.Primary)
  );
  return { embeds: [embed], components: [row] };
}

export async function handleStatusPageButton(interaction: ButtonInteraction): Promise<void> {
  const [, targetId, pageRaw] = interaction.customId.split(':');
  const payload = await buildStatusPage(interaction, targetId, Number(pageRaw) || 0);
  await interaction.update(payload);
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    const target = interaction.options.getUser('user') || interaction.user;
    const payload = await buildStatusPage(interaction, target.id, 0);
    await interaction.editReply(payload);
  } catch (error) {
    console.error('Error in /status command:', error);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: '❌ An error occurred while building status.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while building status.', ephemeral: true }).catch(() => undefined);
    }
  }
}
