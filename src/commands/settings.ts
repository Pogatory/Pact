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
  MessageFlags,
} from 'discord.js';
import { getDb } from '../database/db';
import { dbGet, dbRun } from '../database/helpers';
import { extractNotionDatabaseId, getNotionDatabaseSchema, getNotionToken } from '../services/notionService';
import { cancelBreakReminder, refreshBreakReminder } from '../services/sessionService';
import { buildTextInput } from '../utils/discordComponents';
import { FEATURE_FLAGS, getUserFeatureFlags, setFeatureEnabled, type FeatureFlagName } from '../utils/featureFlags';
import { loadConfig, saveConfig } from '../utils/config';
import { isValidTimeZone, normalizeHHMM } from '../utils/timezone';
import {
  NOTIFICATION_FEATURES,
  getNotificationRoutes,
  parseRouteInput,
  setNotificationRoute,
  type NotificationFeature,
} from '../services/notificationService';import { getRealityCalendar, setRealityCalendar } from '../services/realityCalendarService';
import { syncPrebuiltHabitFlag } from '../services/prebuiltHabitService';

const PAGE_COUNT = 3;

export const data = new SlashCommandBuilder()
  .setName('settings')
  .setDescription('Personal settings interface: timezone, reminders, feature flags, and Notion');

const textField = (id: string, label: string, required = false, value?: string) =>
  new ActionRowBuilder<TextInputBuilder>().addComponents(
    buildTextInput({ id, label, required, value, style: TextInputStyle.Short })
  );

async function getUserSettings(userId: string) {
  return dbGet<any>(getDb(), 'SELECT * FROM user_settings WHERE user_id = ?', [userId]);
}

async function resolveChannelByName(interaction: ButtonInteraction | ModalSubmitInteraction, input: string): Promise<string | null> {
  const guild = interaction.guild;
  if (!guild) return null;
  const cleaned = input.trim().replace(/^#/, '').toLowerCase();
  if (!cleaned) return null;
  if (/^\d+$/.test(cleaned)) {
    const byId = guild.channels.cache.get(cleaned) || await guild.channels.fetch(cleaned).catch(() => null);
    if (byId) return byId.id;
  }
  const match = (list: any[]) => list.find(ch => ch && ch.name && ch.name.toLowerCase() === cleaned)
    || list.find(ch => ch && ch.name && ch.name.toLowerCase().includes(cleaned));
  const cached = match(Array.from(guild.channels.cache.values()) as any[]);
  if (cached) return cached.id;
  try {
    const active = await guild.channels.fetchActiveThreads();
    const thread = match(Array.from(active.threads.values()) as any[]);
    if (thread) return thread.id;
  } catch {}
  return null;
}

export async function buildSettingsPage(
  interaction: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction,
  userId: string,
  page: number
): Promise<{ embeds: EmbedBuilder[]; components: Array<ActionRowBuilder<ButtonBuilder>> }> {
  const safePage = ((page % PAGE_COUNT) + PAGE_COUNT) % PAGE_COUNT;
  const settings = await getUserSettings(userId);
  const guildConfig = interaction.guildId ? loadConfig().guilds[interaction.guildId] : undefined;
  let embed: EmbedBuilder;

  if (safePage === 0) {
    const reminderChannelId = settings?.personal_channel_id;
    const summaryChannelId = settings?.daily_summary_channel_id;
    const dmEnabled = Boolean(Number(settings?.dm_summary_enabled));
    const breakReminderEnabled = settings?.break_reminder_enabled === undefined
      ? true
      : Boolean(Number(settings.break_reminder_enabled));
    const routes = await getNotificationRoutes(userId);
    const reality = await getRealityCalendar(userId);
    const routeSummary = NOTIFICATION_FEATURES.map(({ key, label }) => {
      const route = routes[key];
      return `${label}: ${route.mode === 'dm' ? 'DM' : route.channelId ? `<#${route.channelId}>` : 'not set'}`;
    }).join('\n');
    embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('⚙️ Personal Settings')
      .addFields(
        { name: 'Timezone', value: settings?.timezone || 'UTC', inline: true },
        { name: 'Reminder channel', value: reminderChannelId ? `<#${reminderChannelId}>` : 'not configured', inline: true },
        { name: 'Summary / weekly review channel', value: summaryChannelId ? `<#${summaryChannelId}>` : 'not configured', inline: true },
        {
          name: 'Daily summary',
          value: settings?.daily_summary_time
            ? `${settings.daily_summary_time} • ${dmEnabled ? 'private DMs' : summaryChannelId ? `<#${summaryChannelId}>` : 'no destination'}`
            : 'not configured',
          inline: false,
        },
        {
          name: 'Productivity threshold',
          value: [
            `Mode: ${settings?.productivity_threshold_mode === 'stdev' ? 'stdev' : 'percent'}`,
            `Percent: ${settings?.productivity_threshold_percent ?? 10}%`,
            `Stdev multiplier: ${settings?.productivity_threshold_stdev_multiplier ?? 1}`,
          ].join('\n'),
        },
        {
          name: 'Break reminder',
          value: `${breakReminderEnabled ? 'On' : 'Off'} — 1-hour focus reminder, reset by breaks`,
          inline: false,
        },
        { name: 'Notification delivery', value: routeSummary.slice(0, 1024), inline: false },
        {
          name: 'Reality calendar',
          value: reality?.calendar_id
            ? `${Number(reality.enabled) ? 'On' : 'Off'} — \`${reality.calendar_id}\``
            : 'not linked',
          inline: false,
        }
      )
      .setFooter({ text: `Page 1 / ${PAGE_COUNT} • /settings` });
  } else if (safePage === 1) {
    const flags = await getUserFeatureFlags(userId);
    embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('🚩 Feature Flags')
      .setDescription(
        FEATURE_FLAGS.map(flag => `${flags[flag.name] ? '✅' : '⛔'} **${flag.label}** — ${flag.description}`).join('\n') +
          '\n\nUse the buttons below to toggle a flag.'
      )
      .setFooter({ text: `Page 2 / ${PAGE_COUNT} • /settings` });
  } else {
    const notion = Object.entries(guildConfig?.notionCalendar ?? {});
    embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('🗓️ Your Notion Connections')
      .setDescription(
        notion.length
          ? notion
              .map(
                ([label, cal]) =>
                  `**${label}** — <@${cal.userId}>\nDatabase: \`${cal.databaseId}\` • Date: \`${cal.dateProperty ?? 'auto'}\``
              )
              .join('\n\n')
          : 'No Notion databases connected yet. Use the buttons below to connect one.'
      )
      .setFooter({ text: `Page 3 / ${PAGE_COUNT} • /settings` });
  }

  const rows: Array<ActionRowBuilder<ButtonBuilder>> = [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`settings_page:${userId}:${(safePage - 1 + PAGE_COUNT) % PAGE_COUNT}`).setLabel('Previous').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`settings_page:${userId}:${(safePage + 1) % PAGE_COUNT}`).setLabel('Next').setStyle(ButtonStyle.Primary)
    ),
  ];
  if (safePage === 0) {
    const breakReminderEnabled = settings?.break_reminder_enabled === undefined
      ? true
      : Boolean(Number(settings.break_reminder_enabled));
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('settings_edit_timezone').setLabel('Timezone').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('settings_edit_channel').setLabel('Reminder Channel').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('settings_edit_summary_channel').setLabel('Summary Channel').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('settings_edit_summary').setLabel('Summary').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('settings_edit_productivity').setLabel('Productivity').setStyle(ButtonStyle.Primary)
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId('settings_toggle_break_reminder')
          .setLabel(`Break Reminder: ${breakReminderEnabled ? 'On' : 'Off'}`)
          .setStyle(breakReminderEnabled ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('settings_edit_routes').setLabel('Notification Delivery').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('settings_edit_reality').setLabel('Reality Calendar').setStyle(ButtonStyle.Primary)
      )
    );
  } else if (safePage === 1) {
    const flags = await getUserFeatureFlags(userId);
    for (let i = 0; i < FEATURE_FLAGS.length; i += 5) {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          ...FEATURE_FLAGS.slice(i, i + 5).map(flag =>
            new ButtonBuilder()
              .setCustomId(`settings_toggle_flag:${flag.name}`)
              .setLabel(`${flags[flag.name] ? '✅' : '⛔'} ${flag.label}`.slice(0, 80))
              .setStyle(flags[flag.name] ? ButtonStyle.Success : ButtonStyle.Secondary)
          )
        )
      )
    }
  } else {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('settings_notion_connect').setLabel('Connect Notion').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('settings_notion_disconnect').setLabel('Disconnect Notion').setStyle(ButtonStyle.Danger)
      )
    );
  }
  return { embeds: [embed], components: rows };
}

export async function handleSettingsButton(interaction: ButtonInteraction): Promise<void> {
  const userId = interaction.user.id;
  if (interaction.customId.startsWith('settings_page:')) {
    const [, targetId, pageRaw] = interaction.customId.split(':');
    await interaction.update(await buildSettingsPage(interaction, targetId, Number(pageRaw) || 0));
    return;
  }
  if (interaction.customId.startsWith('settings_toggle_flag:')) {
    const feature = interaction.customId.split(':')[1] as FeatureFlagName;
    const flags = await getUserFeatureFlags(userId);
    const next = !flags[feature];
    const settings = await getUserSettings(userId);
    const guildId = interaction.guildId ?? settings?.guild_id ?? 'dm';
    const isPrebuiltHabitFlag = feature === 'heartCoherenceEnabled' || feature === 'environmentHabitEnabled';
    if (next && isPrebuiltHabitFlag && guildId === 'dm') {
      await interaction.reply({
        content: '⚠️ Prebuilt habits are per server. Toggle this flag inside your server so the habit can be created there.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await setFeatureEnabled(userId, feature, next);
    if (guildId !== 'dm') {
      await syncPrebuiltHabitFlag(userId, guildId, feature, next);
    }
    await interaction.update(await buildSettingsPage(interaction, userId, 1));
    return;
  }
  if (interaction.customId === 'settings_toggle_break_reminder') {
    const current = await getUserSettings(userId);
    const currentlyEnabled = current?.break_reminder_enabled === undefined
      ? true
      : Boolean(Number(current.break_reminder_enabled));
    const nextEnabled = !currentlyEnabled;
    await dbRun(
      getDb(),
      `INSERT INTO user_settings (user_id, guild_id, break_reminder_enabled, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         guild_id = excluded.guild_id,
         break_reminder_enabled = excluded.break_reminder_enabled,
         updated_at = datetime('now')`,
      [userId, interaction.guildId ?? 'dm', nextEnabled ? 1 : 0]
    );
    if (nextEnabled && interaction.guildId) {
      await refreshBreakReminder(interaction.client, interaction.guildId, userId);
    } else if (!nextEnabled) {
      cancelBreakReminder(userId);
    }
    await interaction.update(await buildSettingsPage(interaction, userId, 0));
    return;
  }
  const settings = await getUserSettings(userId);
  const modal = new ModalBuilder();
  if (interaction.customId === 'settings_edit_timezone') {
    modal.setCustomId('settings_timezone_modal').setTitle('Set Timezone');
    modal.addComponents(textField('timezone', 'IANA timezone (e.g. America/New_York)', true, settings?.timezone || 'UTC'));
  } else if (interaction.customId === 'settings_edit_channel') {
    modal.setCustomId('settings_channel_modal').setTitle('Set Reminder Channel');
    modal.addComponents(textField('channel_name', 'Channel or thread name (or ID)', true));
  } else if (interaction.customId === 'settings_edit_summary_channel') {
    modal.setCustomId('settings_summary_channel_modal').setTitle('Set Summary Channel');
    modal.addComponents(textField('channel_name', 'Channel or thread name (or ID)', true));
  } else if (interaction.customId === 'settings_edit_summary') {
    modal.setCustomId('settings_summary_modal').setTitle('Configure Daily Summary');
    modal.addComponents(
      textField('time', 'Time HH:MM (optional)', false, settings?.daily_summary_time || '18:00'),
      textField('timezone', 'Timezone (optional)', false, settings?.timezone || ''),
      textField('dm', 'Send summary in private DMs (true/false)', false, Number(settings?.dm_summary_enabled) ? 'true' : 'false')
    );
  } else if (interaction.customId === 'settings_edit_productivity') {
    modal.setCustomId('settings_productivity_modal').setTitle('Productivity Thresholds');
    modal.addComponents(
      textField('mode', 'Mode: percent or stdev', false, settings?.productivity_threshold_mode || 'percent'),
      textField('percent', 'Percent threshold (default 10)', false, String(settings?.productivity_threshold_percent ?? 10)),
      textField('stdev_multiplier', 'Stdev multiplier (default 1)', false, String(settings?.productivity_threshold_stdev_multiplier ?? 1))
    );
  } else if (interaction.customId === 'settings_notion_connect') {
    modal.setCustomId('settings_notion_connect_modal').setTitle('Connect Notion Database');
    modal.addComponents(
      textField('database_id', 'Notion database ID or URL', true),
      textField('label', 'Label (default: default)', false, 'default'),
      textField('date_property', 'Date property (optional)', false),
      textField('title_property', 'Title property (optional)', false)
    );
  } else if (interaction.customId === 'settings_notion_disconnect') {
    modal.setCustomId('settings_notion_disconnect_modal').setTitle('Disconnect Notion Database');
    modal.addComponents(textField('label', 'Label to disconnect', false, 'default'));
  } else if (interaction.customId === 'settings_edit_routes') {
    const routes = await getNotificationRoutes(userId);
    const current = (key: NotificationFeature) => {
      const route = routes[key];
      return route.mode === 'dm' ? 'dm' : route.channelId ?? '';
    };
    modal.setCustomId('settings_routes_modal').setTitle('Notification Delivery');
    modal.addComponents(
      textField('daily_summary', 'Daily summary: dm or channel/thread', false, current('daily_summary')),
      textField('break_reminder', 'Break reminders: dm or channel/thread', false, current('break_reminder')),
      textField('session', 'Session notices: dm or channel/thread', false, current('session')),
      textField('calendar', 'Calendar notices: dm or channel/thread', false, current('calendar'))
    );
  } else if (interaction.customId === 'settings_edit_reality') {
    const reality = await getRealityCalendar(userId);
    modal.setCustomId('settings_reality_modal').setTitle('Reality Calendar');
    modal.addComponents(
      textField('calendar_id', 'Calendar ID (blank to unlink)', false, reality?.calendar_id ?? ''),
      textField('enabled', 'Enabled (true/false)', false, reality?.calendar_id ? String(Boolean(Number(reality.enabled))) : 'true')
    );
  } else {
    await interaction.reply({ content: 'Unknown settings action.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.showModal(modal);
}

export async function handleSettingsModal(interaction: ModalSubmitInteraction): Promise<void> {
  const userId = interaction.user.id;
  const guildId = interaction.guildId;
  const db = getDb();
  const field = (id: string) => interaction.fields.getTextInputValue(id).trim();

  if (interaction.customId === 'settings_timezone_modal') {
    const timezone = field('timezone');
    if (!isValidTimeZone(timezone)) {
      await interaction.reply({ content: '❌ Invalid IANA timezone.', flags: MessageFlags.Ephemeral });
      return;
    }
    await dbRun(
      db,
      `INSERT INTO user_settings (user_id, guild_id, timezone, updated_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET guild_id = excluded.guild_id, timezone = excluded.timezone, updated_at = datetime('now')`,
      [userId, guildId, timezone]
    );
    await interaction.reply({ content: `✅ Timezone set to **${timezone}**.`, flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.customId === 'settings_channel_modal') {
    const channelId = await resolveChannelByName(interaction, field('channel_name'));
    if (!channelId) {
      await interaction.reply({ content: '❌ Channel or thread not found. Use its name or ID.', flags: MessageFlags.Ephemeral });
      return;
    }
    await dbRun(
      db,
      `INSERT INTO user_settings (user_id, guild_id, personal_channel_id, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET personal_channel_id = excluded.personal_channel_id, updated_at = datetime('now')`,
      [userId, guildId, channelId]
    );
    await interaction.reply({ content: `✅ Reminder channel set to <#${channelId}>.`, flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.customId === 'settings_summary_channel_modal') {
    const channelId = await resolveChannelByName(interaction, field('channel_name'));
    if (!channelId) {
      await interaction.reply({ content: '❌ Channel or thread not found. Use its name or ID.', flags: MessageFlags.Ephemeral });
      return;
    }
    await dbRun(
      db,
      `INSERT INTO user_settings (user_id, guild_id, daily_summary_channel_id, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET daily_summary_channel_id = excluded.daily_summary_channel_id, updated_at = datetime('now')`,
      [userId, guildId, channelId]
    );
    await interaction.reply({ content: `✅ Summary / weekly review channel set to <#${channelId}>.`, flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.customId === 'settings_summary_modal') {
    const current = await getUserSettings(userId);
    const timeRaw = field('time');
    const time = timeRaw ? normalizeHHMM(timeRaw) : normalizeHHMM(current?.daily_summary_time);
    if (!time) {
      await interaction.reply({ content: '❌ Invalid time. Use HH:MM.', flags: MessageFlags.Ephemeral });
      return;
    }
    const tzRaw = field('timezone');
    if (tzRaw && !isValidTimeZone(tzRaw)) {
      await interaction.reply({ content: '❌ Invalid timezone.', flags: MessageFlags.Ephemeral });
      return;
    }
    const dmRaw = field('dm').toLowerCase();
    if (dmRaw && dmRaw !== 'true' && dmRaw !== 'false') {
      await interaction.reply({ content: '❌ DM delivery must be `true` or `false`.', flags: MessageFlags.Ephemeral });
      return;
    }
    const dm = dmRaw === 'true' ? 1 : dmRaw === 'false' ? 0 : Number(current?.dm_summary_enabled) ? 1 : 0;
    await dbRun(
      db,
      `INSERT INTO user_settings (user_id, guild_id, daily_summary_time, dm_summary_enabled, timezone, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         daily_summary_time = excluded.daily_summary_time,
         dm_summary_enabled = excluded.dm_summary_enabled,
         timezone = COALESCE(excluded.timezone, user_settings.timezone),
         updated_at = datetime('now')`,
      [userId, guildId, time, dm, tzRaw || current?.timezone || null]
    );
    // Keep the per-feature route in sync so the summary DM toggle and Notification Delivery agree.
    const summaryChannel = current?.daily_summary_channel_id || current?.personal_channel_id || null;
    if (dm) {
      await setNotificationRoute(userId, 'daily_summary', 'dm', null);
    } else if (summaryChannel) {
      await setNotificationRoute(userId, 'daily_summary', 'channel', summaryChannel);
    }
    await interaction.reply({ content: `✅ Daily summary set to ${time} (DM: ${dm ? 'yes' : 'no'}).`, flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.customId === 'settings_routes_modal') {
    const updates: string[] = [];
    for (const { key, label } of NOTIFICATION_FEATURES) {
      const parsed = parseRouteInput(field(key));
      if (!parsed) continue;
      if (parsed.mode === 'dm') {
        await setNotificationRoute(userId, key, 'dm', null);
        updates.push(`${label}: DM`);
        continue;
      }
      const channelId = await resolveChannelByName(interaction, parsed.channel!);
      if (!channelId) {
        await interaction.reply({ content: `❌ Channel or thread for ${label} not found: ${parsed.channel}`, flags: MessageFlags.Ephemeral });
        return;
      }
      await setNotificationRoute(userId, key, 'channel', channelId);
      updates.push(`${label}: <#${channelId}>`);
    }
    await interaction.reply({
      content: updates.length ? `✅ Notification delivery updated:\n${updates.join('\n')}` : 'No routes changed.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (interaction.customId === 'settings_reality_modal') {
    const calendarId = field('calendar_id');
    const enabledRaw = field('enabled').toLowerCase();
    if (enabledRaw && enabledRaw !== 'true' && enabledRaw !== 'false') {
      await interaction.reply({ content: '❌ Enabled must be `true` or `false`.', flags: MessageFlags.Ephemeral });
      return;
    }
    const enabled = enabledRaw ? enabledRaw === 'true' : true;
    await setRealityCalendar(userId, interaction.guildId ?? 'dm', calendarId || null, enabled && Boolean(calendarId));
    await interaction.reply({
      content: calendarId
        ? `✅ Reality calendar set to \`${calendarId}\` (${enabled ? 'on' : 'off'}). Finished focus sessions will be written there.`
        : '✅ Reality calendar unlinked.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (interaction.customId === 'settings_productivity_modal') {
    const current = await getUserSettings(userId);
    const modeRaw = field('mode').toLowerCase();
    if (modeRaw !== 'percent' && modeRaw !== 'stdev') {
      await interaction.reply({ content: '❌ Mode must be `percent` or `stdev`.', flags: MessageFlags.Ephemeral });
      return;
    }
    const mode = modeRaw;
    const percentRaw = field('percent');
    const multiplierRaw = field('stdev_multiplier');
    const percent = Number(percentRaw);
    const multiplier = Number(multiplierRaw);
    if ((percentRaw && (!Number.isFinite(percent) || percent <= 0)) || (multiplierRaw && (!Number.isFinite(multiplier) || multiplier <= 0))) {
      await interaction.reply({ content: '❌ Threshold values must be positive numbers.', flags: MessageFlags.Ephemeral });
      return;
    }
    const nextPercent = percentRaw ? percent : Number(current?.productivity_threshold_percent ?? 10);
    const nextMultiplier = multiplierRaw ? multiplier : Number(current?.productivity_threshold_stdev_multiplier ?? 1);
    await dbRun(
      db,
      `INSERT INTO user_settings (user_id, guild_id, productivity_threshold_mode, productivity_threshold_percent, productivity_threshold_stdev_multiplier, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET productivity_threshold_mode = excluded.productivity_threshold_mode,
         productivity_threshold_percent = excluded.productivity_threshold_percent,
         productivity_threshold_stdev_multiplier = excluded.productivity_threshold_stdev_multiplier, updated_at = datetime('now')`,
      [userId, guildId, mode, nextPercent, nextMultiplier]
    );
    await interaction.reply({ content: `✅ Productivity threshold updated (${mode}, ${nextPercent}%, x${nextMultiplier}).`, flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.customId === 'settings_notion_connect_modal') {
    if (!guildId) {
      await interaction.reply({ content: '❌ Server-only.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!getNotionToken()) {
      await interaction.reply({ content: '❌ `NOTION_API_TOKEN` is not set in .env.', flags: MessageFlags.Ephemeral });
      return;
    }
    const databaseId = extractNotionDatabaseId(field('database_id'));
    if (!databaseId) {
      await interaction.reply({ content: '❌ Invalid Notion database ID or URL.', flags: MessageFlags.Ephemeral });
      return;
    }
    const label = field('label') || 'default';
    const dateProperty = field('date_property') || undefined;
    const titleProperty = field('title_property') || undefined;
    try {
      const schema = await getNotionDatabaseSchema(databaseId, { dateProperty, titleProperty });
      const config = loadConfig();
      if (!config.guilds[guildId]) config.guilds[guildId] = {};
      if (!config.guilds[guildId].notionCalendar) config.guilds[guildId].notionCalendar = {};
      config.guilds[guildId].notionCalendar![label] = {
        databaseId,
        userId,
        dateProperty: schema.dateProperty,
        titleProperty: schema.titleProperty,
      };
      saveConfig(config);
      await interaction.reply({ content: `✅ Connected Notion database "${label}".`, flags: MessageFlags.Ephemeral });
    } catch (error: any) {
      await interaction.reply({ content: `❌ Could not connect Notion database: ${error.message}`, flags: MessageFlags.Ephemeral });
    }
    return;
  }
  if (interaction.customId === 'settings_notion_disconnect_modal') {
    if (!guildId) {
      await interaction.reply({ content: '❌ Server-only.', flags: MessageFlags.Ephemeral });
      return;
    }
    const label = field('label') || 'default';
    const config = loadConfig();
    const connections = config.guilds[guildId]?.notionCalendar;
    const connection = connections?.[label];
    if (!connection || connection.userId !== userId) {
      await interaction.reply({ content: `❌ No Notion database "${label}" found for you.`, flags: MessageFlags.Ephemeral });
      return;
    }
    delete connections![label];
    if (Object.keys(connections!).length === 0) delete config.guilds[guildId].notionCalendar;
    saveConfig(config);
    await interaction.reply({ content: `✅ Disconnected Notion database "${label}".`, flags: MessageFlags.Ephemeral });
  }
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply(await buildSettingsPage(interaction, interaction.user.id, 0));
  } catch (error) {
    console.error('Error in /settings command:', error);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: '❌ An error occurred while loading settings.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while loading settings.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
    }
  }
}
