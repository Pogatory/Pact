import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ButtonInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  ModalBuilder,
  ModalSubmitInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} from 'discord.js';
import { getAuthUrl } from '../services/googleAuth';
import { getDb } from '../database/db';
import { dbGet } from '../database/helpers';
import { buildDailySummaryMessage, sendToSummaryPlace } from '../services/summaryService';
import { buildTextInput, clip } from '../utils/discordComponents';
import { loadConfig, saveConfig } from '../utils/config';
import { setErrorLoggerAdmin } from '../utils/errorLogger';

const PAGE_COUNT = 3;

export const data = new SlashCommandBuilder()
  .setName('config')
  .setDescription('Multipage admin configuration interface (edits via buttons and forms)')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

async function buildConfigPage(
  interaction: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction,
  page: number
): Promise<{ embeds: EmbedBuilder[]; components: Array<ActionRowBuilder<ButtonBuilder>> }> {
  const config = loadConfig();
  const guildConfig = interaction.guildId ? config.guilds[interaction.guildId] : undefined;
  const safePage = ((page % PAGE_COUNT) + PAGE_COUNT) % PAGE_COUNT;
  let embed: EmbedBuilder;

  if (safePage === 0) {
    embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('⚙️ Pact Configuration')
      .addFields(
        {
          name: 'AI Chatbot',
          value: [
            `Enabled: ${config.ai?.enabled ? 'yes' : 'no'}`,
            `Model: \`${config.ai?.model}\``,
            `Decision model: \`${config.ai?.decisionModel}\``,
            `History limit: ${config.ai?.historyLimit}`,
            `Follow-up messages: ${config.ai?.followUpMessages}`,
            `Reasoning: ${config.ai?.reasoning}`,
            `Max tokens: ${config.ai?.maxTokens}`,
          ].join('\n'),
        },
        {
          name: 'Reminders & Admin',
          value: [
            `Task-start reminder delay: ${config.reminderDelayMinutes} min`,
            `Error-log admin: ${config.adminUserId ? `<@${config.adminUserId}>` : 'not set'}`,
          ].join('\n'),
        },
        {
          name: 'Server',
          value: guildConfig
            ? [
                `Focus voice channel: ${guildConfig.voiceChannelId ? `<#${guildConfig.voiceChannelId}>` : 'not set'}`,
                `Session log channel: ${guildConfig.logChannelId ? `<#${guildConfig.logChannelId}>` : 'not set'}`,
                `Google calendars: ${Object.keys(guildConfig.googleCalendar ?? {}).length}`,
                `Notion databases: ${Object.keys(guildConfig.notionCalendar ?? {}).length}`,
              ].join('\n')
            : 'No server configuration yet.',
        }
      )
      .setFooter({ text: `Page 1 / ${PAGE_COUNT} • /config` });
  } else if (safePage === 1) {
    const calendars = Object.entries(guildConfig?.googleCalendar ?? {});
    embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('📅 Google Calendar Connections')
      .setDescription(
        calendars.length
          ? calendars.map(([label, cal]) => `**${label}** — <@${cal.userId}>\nCalendar: \`${cal.calendarId}\``).join('\n\n')
          : 'No Google Calendars configured yet. Use the Calendar button below to add one.'
      )
      .setFooter({ text: `Page 2 / ${PAGE_COUNT} • /config` });
  } else {
    const notion = Object.entries(guildConfig?.notionCalendar ?? {});
    embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('🗓️ Notion Connections')
      .setDescription(
        notion.length
          ? notion
              .map(
                ([label, cal]) =>
                  `**${label}** — <@${cal.userId}>\nDatabase: \`${cal.databaseId}\` • Date: \`${cal.dateProperty ?? 'auto'}\` • Title: \`${cal.titleProperty ?? 'auto'}\``
              )
              .join('\n\n')
          : 'No Notion databases connected yet. Users connect via `/settings`.'
      )
      .setFooter({ text: `Page 3 / ${PAGE_COUNT} • /config` });
  }

  const rows: Array<ActionRowBuilder<ButtonBuilder>> = [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`config_page:${(safePage - 1 + PAGE_COUNT) % PAGE_COUNT}`).setLabel('Previous').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`config_page:${(safePage + 1) % PAGE_COUNT}`).setLabel('Next').setStyle(ButtonStyle.Primary)
    ),
  ];
  if (safePage === 0) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('config_edit_ai').setLabel('Edit AI').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('config_edit_reminder').setLabel('Reminder').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('config_edit_admin').setLabel('Admin').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('config_edit_setup').setLabel('Setup').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('config_edit_calendar').setLabel('Calendar').setStyle(ButtonStyle.Primary)
      )
    );
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('config_debug_summary').setLabel('Send Debug Summary').setStyle(ButtonStyle.Secondary)
      )
    );
  } else if (safePage === 1) {
    try {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId('config_edit_calendar').setLabel('Edit Calendar').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setLabel('Calendar Auth').setStyle(ButtonStyle.Link).setURL(getAuthUrl())
        )
      );
    } catch {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId('config_edit_calendar').setLabel('Edit Calendar').setStyle(ButtonStyle.Primary)
        )
      );
    }
  }
  return { embeds: [embed], components: rows };
}

const textField = (id: string, label: string, required = false, value?: string) =>
  new ActionRowBuilder<TextInputBuilder>().addComponents(
    buildTextInput({ id, label, required, value, style: TextInputStyle.Short })
  );

export async function handleConfigButton(interaction: ButtonInteraction): Promise<void> {
  if (interaction.customId.startsWith('config_page:')) {
    await interaction.update(await buildConfigPage(interaction, Number(interaction.customId.split(':')[1]) || 0));
    return;
  }
  const config = loadConfig();
  const modal = new ModalBuilder();
  if (interaction.customId === 'config_edit_ai') {
    modal.setCustomId('config_ai_modal').setTitle('Edit AI Chatbot');
    modal.addComponents(
      textField('enabled', 'Enabled (true/false)', true, String(Boolean(config.ai?.enabled))),
      textField('model', 'Main model', false, config.ai?.model),
      textField('decision_model', 'Decision model', false, config.ai?.decisionModel),
      textField('history_limit', 'History limit (1-100)', false, String(config.ai?.historyLimit ?? 10)),
      textField('follow_up_messages', 'Follow-up messages (0-100)', false, String(config.ai?.followUpMessages ?? 10))
    );
  } else if (interaction.customId === 'config_edit_reminder') {
    modal.setCustomId('config_reminder_modal').setTitle('Edit Reminder Delay');
    modal.addComponents(textField('delay_minutes', 'Delay minutes after task start (0-60)', true, String(config.reminderDelayMinutes)));
  } else if (interaction.customId === 'config_edit_admin') {
    modal.setCustomId('config_admin_modal').setTitle('Set Error-Log Admin');
    modal.addComponents(textField('user_id', 'Admin Discord user ID', true, config.adminUserId ?? ''));
  } else if (interaction.customId === 'config_edit_setup') {
    const guild = interaction.guildId ? config.guilds[interaction.guildId] : undefined;
    modal.setCustomId('config_setup_modal').setTitle('Setup Channels');
    modal.addComponents(
      textField('voice_channel_id', 'Focus voice channel ID', true, guild?.voiceChannelId ?? ''),
      textField('log_channel_id', 'Session log channel/thread ID (optional)', false, guild?.logChannelId ?? '')
    );
  } else if (interaction.customId === 'config_debug_summary') {
    modal.setCustomId('config_debug_summary_modal').setTitle('Send Debug Summary');
    modal.addComponents(textField('user_id', 'User ID (leave empty for yourself)', false));
  } else if (interaction.customId === 'config_edit_calendar') {
    modal.setCustomId('config_calendar_modal').setTitle('Add or Remove Google Calendar');
    modal.addComponents(
      textField('action', 'Action: add or remove', true, 'add'),
      textField('label', 'Calendar label', true, 'default'),
      textField('calendar_id', 'Google Calendar ID (for add)', false),
      textField('user_id', 'User ID (for add)', false)
    );
  } else {
    await interaction.reply({ content: 'Unknown config action.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.showModal(modal);
}

export async function handleConfigModal(interaction: ModalSubmitInteraction): Promise<void> {
  const config = loadConfig();
  const guildId = interaction.guildId;
  const field = (id: string) => interaction.fields.getTextInputValue(id).trim();

  if (interaction.customId === 'config_ai_modal') {
    const ai: any = config.ai ?? (config.ai = {} as any);
    const enabledRaw = field('enabled').toLowerCase();
    if (enabledRaw === 'true' || enabledRaw === 'false') ai.enabled = enabledRaw === 'true';
    const model = field('model');
    const decision = field('decision_model');
    const history = Number(field('history_limit'));
    const followUp = Number(field('follow_up_messages'));
    if (model) ai.model = model;
    if (decision) ai.decisionModel = decision;
    if (Number.isFinite(history) && history >= 1) ai.historyLimit = Math.min(100, Math.floor(history));
    if (Number.isFinite(followUp) && followUp >= 0) ai.followUpMessages = Math.min(100, Math.floor(followUp));
    saveConfig(config);
    await interaction.reply({ content: '✅ AI configuration updated.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.customId === 'config_reminder_modal') {
    const delay = Number(field('delay_minutes'));
    if (!Number.isFinite(delay) || delay < 0 || delay > 60) {
      await interaction.reply({ content: '❌ Delay must be 0-60 minutes.', flags: MessageFlags.Ephemeral });
      return;
    }
    config.reminderDelayMinutes = Math.floor(delay);
    saveConfig(config);
    await interaction.reply({ content: `✅ Reminder delay updated to ${config.reminderDelayMinutes} minute(s).`, flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.customId === 'config_admin_modal') {
    const userId = field('user_id');
    if (!/^\d+$/.test(userId)) {
      await interaction.reply({ content: '❌ Invalid user ID.', flags: MessageFlags.Ephemeral });
      return;
    }
    config.adminUserId = userId;
    saveConfig(config);
    setErrorLoggerAdmin(userId);
    await interaction.reply({ content: `✅ Error-log admin set to <@${userId}>.`, flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.customId === 'config_setup_modal') {
    if (!guildId) {
      await interaction.reply({ content: '❌ Server-only.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    const cleanId = (value: string) => value.replace(/^<#(\d+)>$/, '$1');
    const voice = cleanId(field('voice_channel_id'));
    const log = cleanId(field('log_channel_id'));
    const guild = interaction.guild;
    for (const [name, value] of [['voice', voice], ['log', log]] as const) {
      if (!value) continue;
      if (!/^\d+$/.test(value)) {
        await interaction.reply({ content: `❌ Invalid ${name} channel ID.`, flags: MessageFlags.Ephemeral });
        return;
      }
      const channel = guild?.channels.cache.get(value) ?? await guild?.channels.fetch(value).catch(() => null);
      if (!channel) {
        await interaction.reply({ content: `❌ ${name === 'voice' ? 'Voice' : 'Log'} channel not found in this server.`, flags: MessageFlags.Ephemeral });
        return;
      }
    }
    if (voice) config.guilds[guildId].voiceChannelId = voice;
    if (log) config.guilds[guildId].logChannelId = log;
    saveConfig(config);
    await interaction.reply({ content: '✅ Channel setup updated.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.customId === 'config_debug_summary_modal') {
    const targetId = field('user_id') || interaction.user.id;
    const userSettings = await dbGet<any>(getDb(), 'SELECT * FROM user_settings WHERE user_id = ?', [targetId]);
    const settings = {
      ...(userSettings ?? {}),
      user_id: targetId,
      guild_id: guildId,
      timezone: userSettings?.timezone ?? 'UTC',
      dm_summary_enabled: userSettings?.dm_summary_enabled ?? 0,
    };
    const message = await buildDailySummaryMessage(settings, { debug: true });
    const sent = await sendToSummaryPlace(
      interaction.client,
      settings,
      { embeds: message.embeds, files: message.files },
      `<@${targetId}> (Debug summary requested by <@${interaction.user.id}>)`
    );
    await interaction.reply({ content: sent ? `✅ Debug summary sent for <@${targetId}>.` : '❌ Could not deliver debug summary (no DM or channel configured).', flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.customId === 'config_calendar_modal') {
    if (!guildId) {
      await interaction.reply({ content: '❌ Server-only.', flags: MessageFlags.Ephemeral });
      return;
    }
    const action = field('action').toLowerCase();
    const label = field('label') || 'default';
    if (!config.guilds[guildId]) config.guilds[guildId] = {};
    if (action === 'remove') {
      const calendars = config.guilds[guildId].googleCalendar;
      if (calendars?.[label]) {
        delete calendars[label];
        if (Object.keys(calendars).length === 0) delete config.guilds[guildId].googleCalendar;
        saveConfig(config);
        await interaction.reply({ content: `✅ Removed calendar "${label}".`, flags: MessageFlags.Ephemeral });
      } else {
        await interaction.reply({ content: `❌ No calendar "${label}" found.`, flags: MessageFlags.Ephemeral });
      }
      return;
    }
    const calendarId = field('calendar_id');
    const userId = field('user_id');
    if (action !== 'add' || !calendarId || !/^\d+$/.test(userId)) {
      await interaction.reply({ content: '❌ For add, provide calendar_id and numeric user_id.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!config.guilds[guildId].googleCalendar) config.guilds[guildId].googleCalendar = {};
    config.guilds[guildId].googleCalendar![label] = { calendarId, userId };
    saveConfig(config);
    await interaction.reply({ content: `✅ Added calendar "${label}" for <@${userId}>.`, flags: MessageFlags.Ephemeral });
  }
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply(await buildConfigPage(interaction, 0));
  } catch (error) {
    console.error('Error in /config command:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.editReply({ content: '❌ An error occurred while handling configuration.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while handling configuration.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
    }
  }
}
