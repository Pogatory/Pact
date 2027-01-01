import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ButtonInteraction,
  ChatInputCommandInteraction,
  MessageFlags,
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
import { buildTextInput } from '../utils/discordComponents';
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
              `Not-started alerts: ${settings.notStartedEnabled ? 'on' : 'off'}`,
              `Completion alerts: ${settings.completionRateEnabled ? 'on' : 'off'}`,
              `Habit missed alerts: ${settings.habitMissedEnabled ? 'on' : 'off'}`,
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
        new ButtonBuilder().setCustomId('status_acct_alerts').setLabel('Alerts').setStyle(ButtonStyle.Primary)
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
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
      await interaction.reply({ content: 'Lockdown is already off.', flags: MessageFlags.Ephemeral });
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
        buildTextInput({ id: 'user_id', label: 'Partner Discord name or ID', required: true, style: TextInputStyle.Short })
      )
    );
  } else if (interaction.customId === 'status_remove_partner') {
    modal.setCustomId('status_remove_partner_modal').setTitle('Remove Accountability Partner');
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        buildTextInput({ id: 'user_id', label: 'Partner Discord name or ID', required: true, style: TextInputStyle.Short })
      )
    );
  } else if (interaction.customId === 'status_acct_settings') {
    const settings = await ensureAccountabilitySettings(userId, guildId);
    modal.setCustomId('status_acct_modal').setTitle('Accountability Settings');
    const field = (id: string, label: string, value: string, required = false) =>
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        buildTextInput({ id, label, value, required, style: TextInputStyle.Short })
      );
    modal.addComponents(
      field('enabled', 'Enabled (true/false)', String(settings.enabled)),
      field('threshold', 'Completion threshold (0-100)', String(settings.completionThreshold)),
      field('grace', 'Start grace minutes', String(settings.startGraceMinutes)),
      field('daily_check', 'Daily check time (HH:MM)', settings.dailyCheckTime)
    );
  } else if (interaction.customId === 'status_acct_alerts') {
    const settings = await ensureAccountabilitySettings(userId, guildId);
    modal.setCustomId('status_alerts_modal').setTitle('Accountability Alerts');
    const field = (id: string, label: string, value: string) =>
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        buildTextInput({ id, label, value, required: true, style: TextInputStyle.Short })
      );
    modal.addComponents(
      field('not_started', 'Not-started alerts (true/false)', String(settings.notStartedEnabled)),
      field('completion_rate', 'Completion alerts (true/false)', String(settings.completionRateEnabled)),
      field('habit_missed', 'Habit missed alerts (true/false)', String(settings.habitMissedEnabled))
    );
  } else if (interaction.customId === 'status_lockdown_start') {
    modal.setCustomId('status_lockdown_modal').setTitle('Start Lockdown');
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        buildTextInput({ id: 'duration', label: 'Duration (e.g. 2h, 90m, 1d)', required: true, style: TextInputStyle.Short })
      )
    );
  } else {
    await interaction.reply({ content: 'Unknown status action.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.showModal(modal);
}

async function resolvePartnerMatches(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  input: string,
  candidateIds: string[] = []
): Promise<string[]> {
  const cleaned = input.trim().replace(/^<@!?(\d+)>$/, '$1');
  if (!cleaned) return [];
  if (/^\d{15,25}$/.test(cleaned)) return [cleaned];
  const query = cleaned.replace(/^@/, '').toLowerCase();
  const matches = (user: { id: string; username: string; globalName?: string | null }, displayName?: string | null) =>
    [user.username, user.globalName, displayName]
      .filter((name): name is string => Boolean(name))
      .some(name => name.toLowerCase() === query);
  const found = new Set<string>();
  for (const id of candidateIds) {
    const user = await interaction.client.users.fetch(id).catch(() => null);
    if (user && !user.bot && matches(user)) found.add(user.id);
  }
  const guild = interaction.guild;
  if (guild) {
    const members = await guild.members.fetch({ query, limit: 25 }).catch(() => null);
    if (members) {
      for (const member of members.values()) {
        if (!member.user.bot && matches(member.user, member.displayName)) found.add(member.user.id);
      }
    }
  }
  return Array.from(found);
}

function ambiguousPartnerReply(ids: string[]): string {
  const list = ids.slice(0, 10).map(id => `<@${id}>`).join(', ');
  return `Multiple users matched: ${list}. Please use their Discord ID.`;
}

export async function handleStatusModal(interaction: ModalSubmitInteraction): Promise<void> {
  const userId = interaction.user.id;
  const guildId = interaction.guildId!;
  const db = getDb();
  const replyAndRefresh = async (content: string) => {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
  };

  if (interaction.customId === 'status_invite_modal') {
    const matches = await resolvePartnerMatches(interaction, interaction.fields.getTextInputValue('user_id'));
    if (matches.length > 1) {
      await replyAndRefresh(ambiguousPartnerReply(matches));
      return;
    }
    const targetId = matches[0];
    const target = targetId ? await interaction.client.users.fetch(targetId).catch(() => null) : null;
    if (!target || target.bot || target.id === userId) {
      await replyAndRefresh('Could not find that user by name or ID in this server.');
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
    const links = await dbAll<any>(db, 'SELECT user_id, partner_user_id FROM accountability_links WHERE user_id = ? OR partner_user_id = ?', [userId, userId]);
    const candidates = Array.from(new Set(links.flatMap(l => [l.user_id, l.partner_user_id]).filter(id => id !== userId)));
    const matches = await resolvePartnerMatches(interaction, interaction.fields.getTextInputValue('user_id'), candidates);
    if (matches.length > 1) {
      await replyAndRefresh(ambiguousPartnerReply(matches));
      return;
    }
    const targetId = matches[0];
    if (!targetId) {
      await replyAndRefresh('Could not find an accountability partner with that name or ID.');
      return;
    }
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
    const thresholdRaw = interaction.fields.getTextInputValue('threshold').trim();
    const graceRaw = interaction.fields.getTextInputValue('grace').trim();
    const threshold = Number(thresholdRaw);
    const grace = Number(graceRaw);
    const dailyCheck = normalizeHHMM(interaction.fields.getTextInputValue('daily_check'));
    if (!dailyCheck) {
      await replyAndRefresh('Invalid daily check time. Use HH:MM.');
      return;
    }
    if (enabled !== 'true' && enabled !== 'false') {
      await replyAndRefresh('Enabled must be `true` or `false`.');
      return;
    }
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
      await replyAndRefresh('Completion threshold must be a number from 0 to 100.');
      return;
    }
    if (!Number.isFinite(grace) || grace < 0) {
      await replyAndRefresh('Start grace must be a non-negative number of minutes.');
      return;
    }
    settings.enabled = enabled === 'true';
    settings.completionThreshold = threshold;
    settings.startGraceMinutes = grace;
    settings.dailyCheckTime = dailyCheck;
    await upsertAccountabilitySettings(settings);
    await replyAndRefresh('Accountability settings updated.');
    return;
  }

  if (interaction.customId === 'status_alerts_modal') {
    const settings = await ensureAccountabilitySettings(userId, guildId);
    const parseFlag = (id: string): boolean | null => {
      const value = interaction.fields.getTextInputValue(id).trim().toLowerCase();
      if (value === 'true') return true;
      if (value === 'false') return false;
      return null;
    };
    const notStarted = parseFlag('not_started');
    const completion = parseFlag('completion_rate');
    const habitMissed = parseFlag('habit_missed');
    if (notStarted === null || completion === null || habitMissed === null) {
      await replyAndRefresh('Each alert toggle must be `true` or `false`.');
      return;
    }
    settings.notStartedEnabled = notStarted;
    settings.completionRateEnabled = completion;
    settings.habitMissedEnabled = habitMissed;
    await upsertAccountabilitySettings(settings);
    await replyAndRefresh(
      `Accountability alerts updated.\nNot-started: ${notStarted}\nCompletion: ${completion}\nHabit missed: ${habitMissed}`
    );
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
      await interaction.reply({ content: '❌ This command can only be used in a server.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const target = interaction.options.getUser('user') || interaction.user;
    await interaction.editReply(await buildStatusPage(interaction, target.id, 0));
  } catch (error) {
    console.error('Error in /status command:', error);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: '❌ An error occurred while building status.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while building status.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
    }
  }
}
