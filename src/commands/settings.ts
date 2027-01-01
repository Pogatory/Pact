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
  StringSelectMenuBuilder,
  StringSelectMenuInteraction,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} from 'discord.js';
import { getDb } from '../database/db';
import { dbGet, dbRun } from '../database/helpers';
import { extractNotionDatabaseId, getNotionDatabaseSchema, getNotionToken } from '../services/notionService';
import { cancelBreakReminder, refreshBreakReminder } from '../services/sessionService';
import { buildTextInput, clip } from '../utils/discordComponents';
import { FEATURE_FLAGS, getUserFeatureFlags, setFeatureEnabled, type FeatureFlagName } from '../utils/featureFlags';
import { loadConfig, saveConfig } from '../utils/config';
import { isValidTimeZone, normalizeHHMM } from '../utils/timezone';
import {
  NOTIFICATION_FEATURES,
  getNotificationRoutes,
  parseRouteInput,
  setNotificationRoute,
  type NotificationFeature,
} from '../services/notificationService';
import { getRealityCalendar, setRealityCalendar } from '../services/realityCalendarService';
import {
  clearEnvironmentExamples,
  describeHeartCoherence,
  enableHeartCoherenceHabit,
  ENVIRONMENT_HABIT_KIND,
  envWindowMinutes,
  getEnvironmentHabit,
  getHeartCoherenceHabit,
  getNextDayPrioritizationHabit,
  HEART_COHERENCE_KIND,
  NEXT_DAY_PRIORITIZATION_KIND,
  setEnvironmentMode,
  setEnvironmentWindow,
  setPrebuiltHabitEnabled,
  startEnvExampleCapture,
} from '../services/prebuiltHabitService';
import { parseHabitConfig, parseHHMMToMinutes } from '../services/customHabitService';

const PAGE_COUNT = 3;

export const data = new SlashCommandBuilder()
  .setName('settings')
  .setDescription('Personal settings: basics, summary, delivery, feature flags, prebuilt habits, and integrations');

const textField = (id: string, label: string, required = false, value?: string) =>
  new ActionRowBuilder<TextInputBuilder>().addComponents(
    buildTextInput({ id, label, required, value, style: TextInputStyle.Short })
  );

async function getUserSettings(userId: string) {
  return dbGet<any>(getDb(), 'SELECT * FROM user_settings WHERE user_id = ?', [userId]);
}

async function resolveChannelByName(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  input: string
): Promise<string | null> {
  const guild = interaction.guild;
  if (!guild) return null;
  const cleaned = input.trim().replace(/^<#(\d+)>$/, '$1').replace(/^#/, '').toLowerCase();
  if (!cleaned) return null;
  if (/^\d+$/.test(cleaned)) {
    const byId = guild.channels.cache.get(cleaned) || (await guild.channels.fetch(cleaned).catch(() => null));
    if (byId) return byId.id;
  }
  const match = (list: any[]) =>
    list.find(ch => ch && ch.name && ch.name.toLowerCase() === cleaned) ||
    list.find(ch => ch && ch.name && ch.name.toLowerCase().includes(cleaned));
  const cached = match(Array.from(guild.channels.cache.values()) as any[]);
  if (cached) return cached.id;
  try {
    const active = await guild.channels.fetchActiveThreads();
    const thread = match(Array.from(active.threads.values()) as any[]);
    if (thread) return thread.id;
  } catch {}
  return null;
}

async function resolveVoiceChannelByName(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  input: string
): Promise<string | null> {
  const id = await resolveChannelByName(interaction, input);
  if (!id) return null;
  const guild = interaction.guild;
  const channel = guild?.channels.cache.get(id) ?? (await guild?.channels.fetch(id).catch(() => null));
  if (!channel || !channel.isVoiceBased()) return null;
  return id;
}

export async function buildSettingsPage(
  interaction:
    | ChatInputCommandInteraction
    | ButtonInteraction
    | ModalSubmitInteraction
    | StringSelectMenuInteraction,
  userId: string,
  page: number
): Promise<{ embeds: EmbedBuilder[]; components: Array<ActionRowBuilder<any>> }> {
  const safePage = ((page % PAGE_COUNT) + PAGE_COUNT) % PAGE_COUNT;
  const settings = await getUserSettings(userId);
  const guildConfig = interaction.guildId ? loadConfig().guilds[interaction.guildId] : undefined;
  const rows: Array<ActionRowBuilder<any>> = [];
  let embed: EmbedBuilder;

  if (safePage === 0) {
    const breakReminderEnabled =
      settings?.break_reminder_enabled === undefined ? true : Boolean(Number(settings.break_reminder_enabled));
    const routes = await getNotificationRoutes(userId);
    const routeSummary = NOTIFICATION_FEATURES.map(({ key, label }) => {
      const route = routes[key];
      return `${label}: ${route.mode === 'dm' ? 'DM' : route.channelId ? `<#${route.channelId}>` : 'not set'}`;
    }).join('\n');
    embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('⚙️ Personal Settings')
      .addFields(
        { name: 'Timezone', value: settings?.timezone || 'UTC', inline: true },
        {
          name: 'Reminder channel',
          value: settings?.personal_channel_id ? `<#${settings.personal_channel_id}>` : 'not configured',
          inline: true,
        },
        {
          name: 'Summary / weekly review channel',
          value: settings?.daily_summary_channel_id ? `<#${settings.daily_summary_channel_id}>` : 'not configured',
          inline: true,
        },
        {
          name: 'Daily summary',
          value: settings?.daily_summary_time ? `${settings.daily_summary_time} (timezone above)` : 'not configured',
          inline: false,
        },
        { name: 'Notification delivery', value: routeSummary.slice(0, 1024), inline: false },
        {
          name: 'Break reminder & productivity',
          value: [
            `Break reminder: ${breakReminderEnabled ? 'On' : 'Off'}`,
            `Productivity threshold: ${settings?.productivity_threshold_mode === 'stdev' ? 'stdev' : 'percent'} • ` +
              `${settings?.productivity_threshold_percent ?? 10}% • x${settings?.productivity_threshold_stdev_multiplier ?? 1}`,
          ].join('\n'),
          inline: false,
        }
      )
      .setFooter({ text: `Page 1 / ${PAGE_COUNT} • /settings` });
  } else if (safePage === 1) {
    const flags = await getUserFeatureFlags(userId);
    const heart = await getHeartCoherenceHabit(userId, interaction.guildId ?? settings?.guild_id ?? '');
    const env = await getEnvironmentHabit(userId, interaction.guildId ?? settings?.guild_id ?? '');
    const prioritization = await getNextDayPrioritizationHabit(userId, interaction.guildId ?? settings?.guild_id ?? '');
    const envConfig = env ? parseHabitConfig(env) : null;
    const prebuiltLines: string[] = [];
    if (flags.habitTrackingEnabled) {
      prebuiltLines.push(
        `**Heart coherence**: ${heart ? describeHeartCoherence(heart) : 'off — toggle it in the prebuilt habits dropdown'}`
      );
      prebuiltLines.push(
        `**Environment optimization**: ${
          env
            ? `Mode: ${envConfig?.mode === 'every' ? 'every session' : 'first session of the day'} • ` +
              `Examples: ${(envConfig?.examples ?? []).length} • Window: ${envWindowMinutes((envConfig as any) ?? { mode: 'daily', examples: [] })}m`
            : 'off — toggle it in the prebuilt habits dropdown'
        }`
      );
      prebuiltLines.push(
        `**Next day prioritization**: ${prioritization ? 'on — asked alongside the daily summary' : 'off — toggle it in the prebuilt habits dropdown'}`
      );
    }
    embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('🚩 Feature Flags & Prebuilt Habits')
      .setDescription(
        FEATURE_FLAGS.map(flag => `${flags[flag.name] ? '✅' : '⛔'} **${flag.label}** — ${flag.description}`).join('\n') +
          '\n\nSelect the flags you want enabled in the dropdown below.' +
          (prebuiltLines.length ? `\n\n${prebuiltLines.join('\n')}` : '') +
          '\n\n_Prebuilt habits are per server and available when the Habit tracker flag is enabled._'
      )
      .setFooter({ text: `Page 2 / ${PAGE_COUNT} • /settings` });
  } else {
    const notion = Object.entries(guildConfig?.notionCalendar ?? {});
    const reality = await getRealityCalendar(userId);
    embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('🗓️ Integrations')
      .addFields(
        {
          name: 'Notion databases',
          value: notion.length
            ? notion
                .map(
                  ([label, cal]) =>
                    `**${label}** — <@${cal.userId}>\nDatabase: \`${cal.databaseId}\` • Date: \`${cal.dateProperty ?? 'auto'}\``
                )
                .join('\n\n')
                .slice(0, 1024)
            : 'No Notion databases connected yet.',
        },
        {
          name: 'Reality calendar',
          value: reality?.calendar_id ? `\`${reality.calendar_id}\`` : 'not linked',
        }
      )
      .setFooter({ text: `Page 3 / ${PAGE_COUNT} • /settings` });
  }

  if (safePage === 1) {
    const flags = await getUserFeatureFlags(userId);
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('settings_flags_select')
          .setPlaceholder('Select enabled feature flags')
          .setMinValues(0)
          .setMaxValues(FEATURE_FLAGS.length)
          .addOptions(
            FEATURE_FLAGS.map(flag => ({
              label: clip(`${flags[flag.name] ? '✅' : '⛔'} ${flag.label}`, 100),
              description: clip(flag.description, 100),
              value: flag.name,
              default: flags[flag.name],
            }))
          )
      )
    );
    if (flags.habitTrackingEnabled) {
      const guildId = interaction.guildId ?? settings?.guild_id ?? '';
      const heart = await getHeartCoherenceHabit(userId, guildId);
      const env = await getEnvironmentHabit(userId, guildId);
      const prioritization = await getNextDayPrioritizationHabit(userId, guildId);
      rows.push(
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId('settings_prebuilt_select')
            .setPlaceholder('Select enabled prebuilt habits')
            .setMinValues(0)
            .setMaxValues(3)
            .addOptions(
              {
                label: clip(`${heart ? '✅' : '⛔'} Heart coherence`, 100),
                description: clip('Voice-channel heart coherence session with mp3', 100),
                value: HEART_COHERENCE_KIND,
                default: Boolean(heart),
              },
              {
                label: clip(`${env ? '✅' : '⛔'} Environment optimization`, 100),
                description: clip('Photo check of your workspace before sessions', 100),
                value: ENVIRONMENT_HABIT_KIND,
                default: Boolean(env),
              },
              {
                label: clip(`${prioritization ? '✅' : '⛔'} Next day prioritization`, 100),
                description: clip('Pick tomorrow\'s most important task with the daily summary', 100),
                value: NEXT_DAY_PRIORITIZATION_KIND,
                default: Boolean(prioritization),
              }
            )
        )
      );
    }
  }

  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`settings_page:${userId}:${(safePage - 1 + PAGE_COUNT) % PAGE_COUNT}`)
        .setLabel('Previous')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`settings_page:${userId}:${(safePage + 1) % PAGE_COUNT}`)
        .setLabel('Next')
        .setStyle(ButtonStyle.Primary)
    )
  );

  if (safePage === 0) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('settings_edit_basics').setLabel('Basics').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('settings_edit_summary').setLabel('Summary & Productivity').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('settings_edit_delivery').setLabel('Delivery').setStyle(ButtonStyle.Primary)
      )
    );
  } else if (safePage === 1) {
    const flags = await getUserFeatureFlags(userId);
    const prebuiltButtons: ButtonBuilder[] = [];
    if (flags.habitTrackingEnabled) {
      const guildId = interaction.guildId ?? settings?.guild_id ?? '';
      const heart = await getHeartCoherenceHabit(userId, guildId);
      const env = await getEnvironmentHabit(userId, guildId);
      if (heart) {
        prebuiltButtons.push(
          new ButtonBuilder().setCustomId('settings_edit_heart').setLabel('Heart coherence').setStyle(ButtonStyle.Primary)
        );
      }
      if (env) {
        prebuiltButtons.push(
          new ButtonBuilder().setCustomId('settings_edit_env').setLabel('Environment').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId('settings_add_env_example').setLabel('Add example photo').setStyle(ButtonStyle.Success)
        );
      }
    }
    if (prebuiltButtons.length) {
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...prebuiltButtons));
    }
  } else {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('settings_edit_notion').setLabel('Notion').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('settings_edit_reality').setLabel('Reality Calendar').setStyle(ButtonStyle.Primary)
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

  if (interaction.customId === 'settings_add_env_example') {
    if (!interaction.guildId) {
      await interaction.reply({ content: '❌ Use this in a server.', flags: MessageFlags.Ephemeral });
      return;
    }
    const flags = await getUserFeatureFlags(userId);
    if (!flags.habitTrackingEnabled || !(await getEnvironmentHabit(userId, interaction.guildId))) {
      await interaction.reply({ content: '❌ Enable the **Habit tracker** flag and the Environment optimization habit first.', flags: MessageFlags.Ephemeral });
      return;
    }
    await startEnvExampleCapture(userId, interaction.guildId);
    await interaction.reply({
      content:
        '📷 Send a photo of your optimized working environment in your next message. ' +
        'Put optional AI instructions (e.g. "no phones visible, water bottle nearby") in the message text as the caption. ' +
        'Type `cancel` to stop.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const settings = await getUserSettings(userId);
  const modal = new ModalBuilder();

  if (interaction.customId === 'settings_edit_basics') {
    modal.setCustomId('settings_basics_modal').setTitle('Basics');
    modal.addComponents(
      textField('timezone', 'IANA timezone (e.g. America/New_York)', false, settings?.timezone || 'UTC'),
      textField('reminder_channel', 'Reminder channel/thread (blank keep, none clear)', false, settings?.personal_channel_id ? `<#${settings.personal_channel_id}>` : ''),
      textField('summary_channel', 'Summary channel/thread (blank keep, none clear)', false, settings?.daily_summary_channel_id ? `<#${settings.daily_summary_channel_id}>` : ''),
      textField('break_reminder', 'Hourly break reminder (true/false)', false, settings?.break_reminder_enabled === undefined ? 'true' : String(Boolean(Number(settings.break_reminder_enabled))))
    );
  } else if (interaction.customId === 'settings_edit_summary') {
    modal.setCustomId('settings_summary_modal').setTitle('Summary & Productivity');
    modal.addComponents(
      textField('time', 'Daily summary time HH:MM (blank keeps current)', false, settings?.daily_summary_time || '18:00'),
      textField('dm', 'Daily summary in DMs (true/false)', false, Number(settings?.dm_summary_enabled) ? 'true' : 'false'),
      textField('mode', 'Productivity threshold mode (percent/stdev)', false, settings?.productivity_threshold_mode || 'percent'),
      textField('percent', 'Productivity percent threshold (default 10)', false, String(settings?.productivity_threshold_percent ?? 10)),
      textField('stdev_multiplier', 'Productivity stdev multiplier (default 1)', false, String(settings?.productivity_threshold_stdev_multiplier ?? 1))
    );
  } else if (interaction.customId === 'settings_edit_delivery') {
    const routes = await getNotificationRoutes(userId);
    const current = (key: NotificationFeature) => {
      const route = routes[key];
      return route.mode === 'dm' ? 'dm' : route.channelId ?? '';
    };
    modal.setCustomId('settings_delivery_modal').setTitle('Notification Delivery');
    modal.addComponents(
      textField('daily_summary', 'Daily summary: dm or channel/thread', false, current('daily_summary')),
      textField('break_reminder', 'Break reminders: dm or channel/thread', false, current('break_reminder')),
      textField('session', 'Focus interface: dm or channel/thread', false, current('session')),
      textField('calendar', 'Calendar notices: dm or channel/thread', false, current('calendar'))
    );
  } else if (interaction.customId === 'settings_edit_notion') {
    modal.setCustomId('settings_notion_modal').setTitle('Notion Database');
    modal.addComponents(
      textField('label', 'Label (default: default)', false, 'default'),
      textField('database_id', 'Database ID or URL (leave empty to disconnect)', false),
      textField('date_property', 'Date property (optional)', false),
      textField('title_property', 'Title property (optional)', false)
    );
  } else if (interaction.customId === 'settings_edit_reality') {
    const reality = await getRealityCalendar(userId);
    modal.setCustomId('settings_reality_modal').setTitle('Reality Calendar');
    modal.addComponents(
      textField('calendar_id', 'Calendar ID (blank to unlink)', false, reality?.calendar_id ?? '')
    );
  } else if (interaction.customId === 'settings_edit_heart') {
    const guildId = interaction.guildId ?? settings?.guild_id;
    const habit = guildId ? await getHeartCoherenceHabit(userId, guildId) : undefined;
    const config = habit ? parseHabitConfig(habit) : {};
    const time = habit?.completion_time_minutes;
    modal.setCustomId('settings_heart_modal').setTitle('Heart Coherence Habit');
    modal.addComponents(
      textField('time', 'Join time HH:MM (in your timezone)', true, time !== null && time !== undefined ? `${String(Math.floor(Number(time) / 60)).padStart(2, '0')}:${String(Number(time) % 60).padStart(2, '0')}` : '07:00'),
      textField('channel', 'Voice channel name or ID', true, config.voiceChannelId ? `<#${config.voiceChannelId}>` : ''),
      textField('mp3', 'Play mp3 (true/false)', false, config.playMp3 === false ? 'false' : 'true'),
      textField('window', 'Join window in minutes (default 60)', false, String(config.windowMinutes ?? 60))
    );
  } else if (interaction.customId === 'settings_edit_env') {
    const guildId = interaction.guildId ?? settings?.guild_id;
    const habit = guildId ? await getEnvironmentHabit(userId, guildId) : undefined;
    const config = habit ? (parseHabitConfig(habit) as any) : {};
    modal.setCustomId('settings_env_modal').setTitle('Environment Optimization Habit');
    modal.addComponents(
      textField('mode', 'Mode: every or daily', false, config.mode === 'every' ? 'every' : 'daily'),
      textField('window', 'Minutes to submit the photo (default 10)', false, String(config.windowMinutes ?? envWindowMinutes({ mode: 'daily', examples: [] }))),
      textField('clear_examples', 'Clear example photos (true/false)', false, 'false')
    );
  } else {
    await interaction.reply({ content: 'Unknown settings action.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.showModal(modal);
}

export async function handleSettingsSelectMenu(interaction: StringSelectMenuInteraction): Promise<void> {
  if (interaction.customId !== 'settings_flags_select' && interaction.customId !== 'settings_prebuilt_select') return;
  const userId = interaction.user.id;
  const selected = new Set(interaction.values);
  const settings = await getUserSettings(userId);
  const guildId = interaction.guildId ?? settings?.guild_id ?? null;

  if (interaction.customId === 'settings_prebuilt_select') {
    if (!guildId) {
      await interaction.reply({ content: '❌ Prebuilt habits are configured inside a server.', flags: MessageFlags.Ephemeral });
      return;
    }
    await setPrebuiltHabitEnabled(userId, guildId, HEART_COHERENCE_KIND, selected.has(HEART_COHERENCE_KIND));
    await setPrebuiltHabitEnabled(userId, guildId, ENVIRONMENT_HABIT_KIND, selected.has(ENVIRONMENT_HABIT_KIND));
    await setPrebuiltHabitEnabled(userId, guildId, NEXT_DAY_PRIORITIZATION_KIND, selected.has(NEXT_DAY_PRIORITIZATION_KIND));
    await interaction.update(await buildSettingsPage(interaction, userId, 1));
    return;
  }

  const flags = await getUserFeatureFlags(userId);
  for (const flag of FEATURE_FLAGS) {
    const next = selected.has(flag.name);
    if (next === flags[flag.name]) continue;
    await setFeatureEnabled(userId, flag.name, next);
  }
  await interaction.update(await buildSettingsPage(interaction, userId, 1));
}

export async function handleSettingsModal(interaction: ModalSubmitInteraction): Promise<void> {
  const userId = interaction.user.id;
  const guildId = interaction.guildId;
  const db = getDb();
  const field = (id: string) => interaction.fields.getTextInputValue(id).trim();

  if (interaction.customId === 'settings_basics_modal') {
    const current = await getUserSettings(userId);
    const timezoneRaw = field('timezone');
    if (timezoneRaw && !isValidTimeZone(timezoneRaw)) {
      await interaction.reply({ content: '❌ Invalid IANA timezone.', flags: MessageFlags.Ephemeral });
      return;
    }
    const timezone = timezoneRaw || current?.timezone || 'UTC';

    const resolveChannelField = async (raw: string, currentId?: string | null): Promise<string | null | undefined> => {
      if (!raw) return undefined; // keep
      if (/^none$/i.test(raw)) return null; // clear
      const id = await resolveChannelByName(interaction, raw);
      if (!id) throw new Error(`Channel or thread not found: ${raw}`);
      return id;
    };
    let personalChannelId: string | null | undefined;
    let summaryChannelId: string | null | undefined;
    try {
      personalChannelId = await resolveChannelField(field('reminder_channel'), current?.personal_channel_id);
      summaryChannelId = await resolveChannelField(field('summary_channel'), current?.daily_summary_channel_id);
    } catch (error: any) {
      await interaction.reply({ content: `❌ ${error.message}`, flags: MessageFlags.Ephemeral });
      return;
    }

    const breakRaw = field('break_reminder').toLowerCase();
    if (breakRaw && breakRaw !== 'true' && breakRaw !== 'false') {
      await interaction.reply({ content: '❌ Break reminder must be `true` or `false`.', flags: MessageFlags.Ephemeral });
      return;
    }
    const previousBreak =
      current?.break_reminder_enabled === undefined ? true : Boolean(Number(current.break_reminder_enabled));
    const breakEnabled = breakRaw ? breakRaw === 'true' : previousBreak;

    const nextPersonal = personalChannelId === undefined ? current?.personal_channel_id ?? null : personalChannelId;
    const nextSummary = summaryChannelId === undefined ? current?.daily_summary_channel_id ?? null : summaryChannelId;

    await dbRun(
      db,
      `INSERT INTO user_settings (user_id, guild_id, timezone, personal_channel_id, daily_summary_channel_id, break_reminder_enabled, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         guild_id = COALESCE(excluded.guild_id, user_settings.guild_id),
         timezone = excluded.timezone,
         personal_channel_id = excluded.personal_channel_id,
         daily_summary_channel_id = excluded.daily_summary_channel_id,
         break_reminder_enabled = excluded.break_reminder_enabled,
         updated_at = datetime('now')`,
      [userId, guildId ?? current?.guild_id ?? 'dm', timezone, nextPersonal, nextSummary, breakEnabled ? 1 : 0]
    );

    if (breakEnabled !== previousBreak) {
      if (breakEnabled && guildId) await refreshBreakReminder(interaction.client, guildId, userId);
      else if (!breakEnabled) cancelBreakReminder(userId);
    }

    await interaction.reply({
      content:
        `✅ Basics updated.\nTimezone: ${timezone}\nReminder channel: ${nextPersonal ? `<#${nextPersonal}>` : 'none'}\n` +
        `Summary channel: ${nextSummary ? `<#${nextSummary}>` : 'none'}\nBreak reminder: ${breakEnabled ? 'on' : 'off'}`,
      flags: MessageFlags.Ephemeral,
    });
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
    const dmRaw = field('dm').toLowerCase();
    if (dmRaw && dmRaw !== 'true' && dmRaw !== 'false') {
      await interaction.reply({ content: '❌ DM delivery must be `true` or `false`.', flags: MessageFlags.Ephemeral });
      return;
    }
    const dm = dmRaw === 'true' ? 1 : dmRaw === 'false' ? 0 : Number(current?.dm_summary_enabled) ? 1 : 0;

    const modeRaw = field('mode').toLowerCase();
    if (modeRaw && modeRaw !== 'percent' && modeRaw !== 'stdev') {
      await interaction.reply({ content: '❌ Mode must be `percent` or `stdev`.', flags: MessageFlags.Ephemeral });
      return;
    }
    const mode = modeRaw || (current?.productivity_threshold_mode === 'stdev' ? 'stdev' : 'percent');
    const percentRaw = field('percent');
    const multiplierRaw = field('stdev_multiplier');
    const percent = Number(percentRaw);
    const multiplier = Number(multiplierRaw);
    if (
      (percentRaw && (!Number.isFinite(percent) || percent <= 0)) ||
      (multiplierRaw && (!Number.isFinite(multiplier) || multiplier <= 0))
    ) {
      await interaction.reply({ content: '❌ Threshold values must be positive numbers.', flags: MessageFlags.Ephemeral });
      return;
    }
    const nextPercent = percentRaw ? percent : Number(current?.productivity_threshold_percent ?? 10);
    const nextMultiplier = multiplierRaw ? multiplier : Number(current?.productivity_threshold_stdev_multiplier ?? 1);

    await dbRun(
      db,
      `INSERT INTO user_settings
         (user_id, guild_id, daily_summary_time, dm_summary_enabled, productivity_threshold_mode,
          productivity_threshold_percent, productivity_threshold_stdev_multiplier, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         guild_id = COALESCE(excluded.guild_id, user_settings.guild_id),
         daily_summary_time = excluded.daily_summary_time,
         dm_summary_enabled = excluded.dm_summary_enabled,
         productivity_threshold_mode = excluded.productivity_threshold_mode,
         productivity_threshold_percent = excluded.productivity_threshold_percent,
         productivity_threshold_stdev_multiplier = excluded.productivity_threshold_stdev_multiplier,
         updated_at = datetime('now')`,
      [userId, guildId ?? current?.guild_id ?? 'dm', time, dm, mode, nextPercent, nextMultiplier]
    );

    // Keep the per-feature route in sync so the summary DM toggle and Delivery modal agree.
    const summaryChannel = current?.daily_summary_channel_id || current?.personal_channel_id || null;
    if (dm) await setNotificationRoute(userId, 'daily_summary', 'dm', null);
    else if (summaryChannel) await setNotificationRoute(userId, 'daily_summary', 'channel', summaryChannel);

    await interaction.reply({
      content:
        `✅ Summary & productivity updated.\nTime: ${time} • DM: ${dm ? 'yes' : 'no'}\n` +
        `Productivity: ${mode}, ${nextPercent}%, x${nextMultiplier}`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.customId === 'settings_delivery_modal') {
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
    await setRealityCalendar(userId, guildId ?? 'dm', calendarId || null);
    await interaction.reply({
      content: calendarId
        ? `✅ Reality calendar set to \`${calendarId}\`.`
        : '✅ Reality calendar unlinked.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.customId === 'settings_heart_modal') {
    if (!guildId) {
      await interaction.reply({ content: '❌ Prebuilt habits are configured inside a server.', flags: MessageFlags.Ephemeral });
      return;
    }
    const flags = await getUserFeatureFlags(userId);
    if (!flags.habitTrackingEnabled) {
      await interaction.reply({ content: '❌ Enable the Habit tracker flag first.', flags: MessageFlags.Ephemeral });
      return;
    }
    const timeMinutes = parseHHMMToMinutes(field('time'));
    if (timeMinutes === null) {
      await interaction.reply({ content: '❌ Invalid time. Use 24h HH:MM, e.g. 07:30.', flags: MessageFlags.Ephemeral });
      return;
    }
    const voiceChannelId = await resolveVoiceChannelByName(interaction, field('channel'));
    if (!voiceChannelId) {
      await interaction.reply({ content: '❌ Voice channel not found. Use its name or ID.', flags: MessageFlags.Ephemeral });
      return;
    }
    const mp3Raw = field('mp3').toLowerCase();
    if (mp3Raw && mp3Raw !== 'true' && mp3Raw !== 'false') {
      await interaction.reply({ content: '❌ MP3 must be `true` or `false`.', flags: MessageFlags.Ephemeral });
      return;
    }
    const windowRaw = field('window');
    const windowMinutes = windowRaw ? Number(windowRaw) : undefined;
    if (windowRaw && (!Number.isFinite(windowMinutes) || Number(windowMinutes) <= 0)) {
      await interaction.reply({ content: '❌ Window must be a positive number of minutes.', flags: MessageFlags.Ephemeral });
      return;
    }
    const habit = await enableHeartCoherenceHabit(userId, guildId, {
      timeMinutes,
      voiceChannelId,
      playMp3: mp3Raw ? mp3Raw === 'true' : undefined,
      windowMinutes: windowMinutes ? Math.floor(windowMinutes) : undefined,
    });
    await interaction.reply({ content: `✅ Heart coherence habit updated.\n${describeHeartCoherence(habit)}`, flags: MessageFlags.Ephemeral });
    return;
  }

  if (interaction.customId === 'settings_env_modal') {
    if (!guildId) {
      await interaction.reply({ content: '❌ Prebuilt habits are configured inside a server.', flags: MessageFlags.Ephemeral });
      return;
    }
    const flags = await getUserFeatureFlags(userId);
    if (!flags.habitTrackingEnabled) {
      await interaction.reply({ content: '❌ Enable the Habit tracker flag first.', flags: MessageFlags.Ephemeral });
      return;
    }
    const modeRaw = field('mode').toLowerCase();
    if (modeRaw && modeRaw !== 'every' && modeRaw !== 'daily') {
      await interaction.reply({ content: '❌ Mode must be `every` or `daily`.', flags: MessageFlags.Ephemeral });
      return;
    }
    const windowRaw = field('window');
    const windowMinutes = windowRaw ? Number(windowRaw) : undefined;
    if (windowRaw && (!Number.isFinite(windowMinutes) || Number(windowMinutes) <= 0)) {
      await interaction.reply({ content: '❌ Window must be a positive number of minutes.', flags: MessageFlags.Ephemeral });
      return;
    }
    const clearRaw = field('clear_examples').toLowerCase();
    if (clearRaw && clearRaw !== 'true' && clearRaw !== 'false') {
      await interaction.reply({ content: '❌ Clear examples must be `true` or `false`.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (modeRaw) await setEnvironmentMode(userId, guildId, modeRaw === 'every' ? 'every' : 'daily');
    if (windowMinutes) await setEnvironmentWindow(userId, guildId, Math.floor(windowMinutes));
    if (clearRaw === 'true') await clearEnvironmentExamples(userId, guildId);
    const habit = await getEnvironmentHabit(userId, guildId);
    const config = habit ? (parseHabitConfig(habit) as any) : {};
    await interaction.reply({
      content:
        `✅ Environment habit updated.\nMode: ${config.mode === 'every' ? 'every session' : 'first session of the day'} • ` +
        `Examples: ${(config.examples ?? []).length} • Window: ${envWindowMinutes({ mode: 'daily', examples: [], windowMinutes: config.windowMinutes })}m`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.customId === 'settings_notion_modal') {
    if (!guildId) {
      await interaction.reply({ content: '❌ Server-only.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!getNotionToken()) {
      await interaction.reply({ content: '❌ `NOTION_API_TOKEN` is not set in .env.', flags: MessageFlags.Ephemeral });
      return;
    }
    const label = field('label') || 'default';
    const databaseRaw = field('database_id');

    if (!databaseRaw) {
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
      return;
    }

    const databaseId = extractNotionDatabaseId(databaseRaw);
    if (!databaseId) {
      await interaction.reply({ content: '❌ Invalid Notion database ID or URL.', flags: MessageFlags.Ephemeral });
      return;
    }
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

  await interaction.reply({
    content: '❌ This settings form is outdated. Reopen `/settings`.',
    flags: MessageFlags.Ephemeral,
  }).catch(() => undefined);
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
