import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ButtonInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  ModalBuilder,
  ModalSubmitInteraction,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { getDb } from '../database/db';
import { dbAll, dbGet, dbRun } from '../database/helpers';
import {
  ensureAccountabilitySettings,
  getAccountabilitySettings,
  isLockdownActive,
  upsertAccountabilitySettings,
} from '../services/accountabilityService';
import { getUserTasks } from '../services/taskService';
import { isLateForTaskGroup } from '../utils/lateDetection';
import { formatNoteDateTime, parseDurationMinutes } from '../utils/timeParsing';
import {
  formatDateInTimeZone,
  formatTimeInTimeZone,
  getDayBoundsInTimeZone,
  getUserTimeZone,
  normalizeHHMM,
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
  const row = await dbGet<any>(db, 'SELECT timezone FROM user_settings WHERE user_id = ?', [userId]);
  const timezone = resolveTimeZone(row?.timezone);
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

  const taskMap = new Map<string, { name: string; start?: Date; duration: number; completed: boolean; late: boolean; sessions: any[]; instances: Array<{ id: string; start: Date }> }>();
  for (const session of sessions) {
    const key = session.task_id ? `${session.task_id}_${session.task_name || 'unnamed'}` : 'no_task';
    if (!taskMap.has(key)) {
      taskMap.set(key, {
        name: session.task_name || 'General Focus',
        start: session.task_start_time ? new Date(session.task_start_time) : undefined,
        duration: 0,
        completed: false,
        late: false,
        sessions: [],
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
  const missed = tasks.filter(task => task.start.getTime() <= now.getTime() && !sessions.some(s => s.task_id === task.id));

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
    if (link.status === 'accepted') accepted.add(link.user_id === userId ? link.partner_user_id : link.user_id);
    else if (link.partner_user_id === userId) incoming.push(link.user_id);
    else outgoing.push(link.partner_user_id);
  }
  const lockdownActive = settings ? isLockdownActive(settings) : false;
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🤝 Accountability, Lockdown & Invites')
    .setDescription('Use the buttons below to invite/remove partners, edit settings, or toggle lockdown.')
    .addFields(
      { name: 'Partners', value: accepted.size ? Array.from(accepted).map(id => `<@${id}>`).join(', ') : 'None' },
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
          : 'Not configured yet — use the Settings button.',
      },
      {
        name: 'Lockdown',
        value: lockdownActive && settings?.lockdownUntil
          ? `Active until ${formatNoteDateTime(settings.lockdownUntil, timezone)}`
          : 'Off',
      }
    )
    .setTimestamp();
}

async function buildServerPage(interaction: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction): Promise<EmbedBuilder> {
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
  interaction: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction,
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

  const rows: ActionRowBuilder<ButtonBuilder>[] = [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`status_page:${targetId}:${(safePage - 1 + PAGE_COUNT) % PAGE_COUNT}`)
        .setLabel('Previous')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`status_page:${targetId}:${(safePage + 1) % PAGE_COUNT}`)
        .setLabel('Next')
        .setStyle(ButtonStyle.Primary)
    ),
  ];
  if (safePage === 1) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('status_invite').setLabel('Invite Partner').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('status_remove_partner').setLabel('Remove Partner').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('status_acct_settings').setLabel('Settings').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('status_lockdown_start').setLabel('Start Lockdown').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('status_lockdown_stop').setLabel('Stop Lockdown').setStyle(ButtonStyle.Secondary)
      )
    );
  }
  return { embeds: [embed], components: rows };
}

export async function handleStatusPageButton(interaction: ButtonInteraction): Promise<void> {
  if (interaction.customId.startsWith('status_page:')) {
    const [, targetId, pageRaw] = interaction.customId.split(':');
    await interaction.update(await buildStatusPage(interaction, targetId, Number(pageRaw) || 0));
    return;
  }
  const userId = interaction.user.id;
  const guildId = interaction.guildId!;
  if (interaction.customId === 'status_lockdown_stop') {
    const settings = await getAccountabilitySettings(userId, guildId);
    if (!settings || (!settings.lockdownUntil && !settings.lockdownStartedAt)) {
      await interaction.reply({ content: 'Lockdown is already off.', ephemeral: true });
      return;
    }
    settings.lockdownUntil = null;
    settings.lockdownStartedAt = null;
    await upsertAccountabilitySettings(settings);
    await interaction.update(await buildStatusPage(interaction, userId, 1));
    return;
  }
  const modal = new ModalBuilder();
  if (interaction.customId === 'status_invite') {
    modal.setCustomId('status_invite_modal').setTitle('Invite Accountability Partner');
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId('user_id').setLabel('Partner Discord user ID').setStyle(TextInputStyle.Short).setRequired(true)
      )
    );
  } else if (interaction.customId === 'status_remove_partner') {
    modal.setCustomId('status_remove_partner_modal').setTitle('Remove Accountability Partner');
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId('user_id').setLabel('Partner Discord user ID').setStyle(TextInputStyle.Short).setRequired(true)
      )
    );
  } else if (interaction.customId === 'status_acct_settings') {
    const settings = await ensureAccountabilitySettings(userId, guildId);
    modal.setCustomId('status_acct_modal').setTitle('Accountability Settings');
    const field = (id: string, label: string, value: string, required = false) =>
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setValue(value).setRequired(required)
      );
    modal.addComponents(
      field('enabled', 'Enabled (true/false)', String(settings.enabled)),
      field('threshold', 'Completion threshold (0-100)', String(settings.completionThreshold)),
      field('grace', 'Start grace minutes', String(settings.startGraceMinutes)),
      field('daily_check', 'Daily check time (HH:MM)', settings.dailyCheckTime),
      field('alerts', 'Alerts: not_started,completion_rate,habit_missed', [
        settings.notStartedEnabled ? 'not_started' : '',
        settings.completionRateEnabled ? 'completion_rate' : '',
        settings.habitMissedEnabled ? 'habit_missed' : '',
      ].filter(Boolean).join(','))
    );
  } else if (interaction.customId === 'status_lockdown_start') {
    modal.setCustomId('status_lockdown_modal').setTitle('Start Lockdown');
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId('duration').setLabel('Duration (e.g. 2h, 90m, 1d)').setStyle(TextInputStyle.Short).setRequired(true)
      )
    );
  } else {
    await interaction.reply({ content: 'Unknown status action.', ephemeral: true });
    return;
  }
  await interaction.showModal(modal);
}

export async function handleStatusModal(interaction: ModalSubmitInteraction): Promise<void> {
  const userId = interaction.user.id;
  const guildId = interaction.guildId!;
  const db = getDb();
  const replyAndRefresh = async (content: string) => {
    await interaction.reply({ content, ephemeral: true });
  };

  if (interaction.customId === 'status_invite_modal') {
    const targetId = interaction.fields.getTextInputValue('user_id').trim();
    const target = await interaction.client.users.fetch(targetId).catch(() => null);
    if (!target || target.bot || target.id === userId) {
      await replyAndRefresh('Invalid partner user.');
      return;
    }
    const existing = await dbGet<any>(
      db,
      `SELECT * FROM accountability_links WHERE status = 'accepted' AND ((user_id = ? AND partner_user_id = ?) OR (user_id = ? AND partner_user_id = ?))`,
      [userId, target.id, target.id, userId]
    );
    if (existing) {
      await replyAndRefresh(`<@${target.id}> is already your accountability partner.`);
      return;
    }
    const nowIso = new Date().toISOString();
    await dbRun(
      db,
      `INSERT INTO accountability_links (user_id, partner_user_id, requested_by, guild_id, status, created_at, accepted_at)
       VALUES (?, ?, ?, ?, 'pending', ?, NULL)
       ON CONFLICT(user_id, partner_user_id) DO UPDATE SET requested_by = excluded.requested_by, guild_id = excluded.guild_id, status = 'pending', created_at = excluded.created_at, accepted_at = NULL`,
      [userId, target.id, userId, guildId, nowIso]
    );
    const link = await dbGet<{ id: number }>(db, 'SELECT id FROM accountability_links WHERE user_id = ? AND partner_user_id = ?', [userId, target.id]);
    if (!link) return;
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('Accountability partner request')
      .setDescription(`<@${userId}> wants you to be their accountability partner in **${interaction.guild?.name ?? 'this server'}**.`);
    const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`acct:accept:${link.id}`).setLabel('Accept').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`acct:decline:${link.id}`).setLabel('Decline').setStyle(ButtonStyle.Danger)
    );
    try {
      await target.send({ embeds: [embed], components: [buttons] });
    } catch {
      await dbRun(db, 'DELETE FROM accountability_links WHERE id = ?', [link.id]);
      await replyAndRefresh(`Could not DM <@${target.id}>. They need to allow DMs.`);
      return;
    }
    await ensureAccountabilitySettings(userId, guildId);
    await replyAndRefresh(`Sent an accountability partner request to <@${target.id}>.`);
    return;
  }

  if (interaction.customId === 'status_remove_partner_modal') {
    const targetId = interaction.fields.getTextInputValue('user_id').trim();
    const result = await dbRun(
      db,
      `DELETE FROM accountability_links WHERE (user_id = ? AND partner_user_id = ?) OR (user_id = ? AND partner_user_id = ?)`,
      [userId, targetId, targetId, userId]
    );
    await replyAndRefresh(result.changes > 0 ? `Removed accountability link with <@${targetId}>.` : 'No link found.');
    return;
  }

  if (interaction.customId === 'status_acct_modal') {
    const settings = await ensureAccountabilitySettings(userId, guildId);
    const enabled = interaction.fields.getTextInputValue('enabled').trim().toLowerCase();
    const threshold = Number(interaction.fields.getTextInputValue('threshold'));
    const grace = Number(interaction.fields.getTextInputValue('grace'));
    const dailyCheck = normalizeHHMM(interaction.fields.getTextInputValue('daily_check'));
    if (!dailyCheck) {
      await replyAndRefresh('Invalid daily check time. Use HH:MM.');
      return;
    }
    if (enabled === 'true' || enabled === 'false') settings.enabled = enabled === 'true';
    if (Number.isFinite(threshold)) settings.completionThreshold = Math.max(0, Math.min(100, threshold));
    if (Number.isFinite(grace)) settings.startGraceMinutes = Math.max(0, grace);
    settings.dailyCheckTime = dailyCheck;
    const alerts = interaction.fields.getTextInputValue('alerts').toLowerCase();
    settings.notStartedEnabled = alerts.includes('not_started');
    settings.completionRateEnabled = alerts.includes('completion_rate');
    settings.habitMissedEnabled = alerts.includes('habit_missed');
    await upsertAccountabilitySettings(settings);
    await replyAndRefresh('Accountability settings updated.');
    return;
  }

  if (interaction.customId === 'status_lockdown_modal') {
    const minutes = parseDurationMinutes(interaction.fields.getTextInputValue('duration'));
    if (!minutes || minutes <= 0 || minutes > 60 * 24 * 30) {
      await replyAndRefresh('Invalid duration. Examples: `30m`, `2h`, `90m`, `1d` (max 30 days).');
      return;
    }
    const settings = await ensureAccountabilitySettings(userId, guildId);
    const now = new Date();
    settings.lockdownStartedAt = now.toISOString();
    settings.lockdownUntil = new Date(now.getTime() + minutes * 60 * 1000).toISOString();
    await upsertAccountabilitySettings(settings);
    await replyAndRefresh('Lockdown started.');
  }
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: '❌ This command can only be used in a server.', ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    const target = interaction.options.getUser('user') || interaction.user;
    await interaction.editReply(await buildStatusPage(interaction, target.id, 0));
  } catch (error) {
    console.error('Error in /status command:', error);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: '❌ An error occurred while building status.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while building status.', ephemeral: true }).catch(() => undefined);
    }
  }
}
