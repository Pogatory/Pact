import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ButtonInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { execute as executeConfig } from '../services/configView';
import { loadConfig } from '../utils/config';
import { logError } from '../utils/errorLogger';

const PAGE_COUNT = 3;

export const data = new SlashCommandBuilder()
  .setName('config')
  .setDescription('Multipage configuration overview, Google Calendar and Notion connections (Admin)')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addStringOption(option =>
    option
      .setName('action')
      .setDescription('Optional edit action (omit to view the multipage overview)')
      .setRequired(false)
      .addChoices(
        { name: 'Show overview', value: 'show' },
        { name: 'Edit AI chatbot', value: 'ai' },
        { name: 'Edit reminder delay', value: 'reminder' },
        { name: 'Set error-log admin', value: 'admin' },
        { name: 'Send debug summary', value: 'debug-summary' },
        { name: 'Shutdown bot', value: 'shutdown' }
      )
  )
  .addBooleanOption(opt => opt.setName('enabled').setDescription('AI: enable or disable the chatbot').setRequired(false))
  .addStringOption(opt => opt.setName('model').setDescription('AI: main chat model ID').setRequired(false))
  .addStringOption(opt => opt.setName('decision_model').setDescription('AI: decision model ID').setRequired(false))
  .addIntegerOption(opt => opt.setName('history_limit').setDescription('AI: recent messages read (1-100)').setRequired(false).setMinValue(1).setMaxValue(100))
  .addIntegerOption(opt => opt.setName('follow_up_messages').setDescription('AI: messages considered after a ping (0-100)').setRequired(false).setMinValue(0).setMaxValue(100))
  .addStringOption(opt =>
    opt
      .setName('reasoning')
      .setDescription('AI: reasoning effort')
      .setRequired(false)
      .addChoices(
        { name: 'Off', value: 'off' },
        { name: 'Low', value: 'low' },
        { name: 'Medium', value: 'medium' },
        { name: 'High', value: 'high' }
      )
  )
  .addIntegerOption(opt => opt.setName('max_tokens').setDescription('AI: maximum completion tokens (64-8192)').setRequired(false).setMinValue(64).setMaxValue(8192))
  .addIntegerOption(opt => opt.setName('delay_minutes').setDescription('Reminder: minutes after task start (0-60)').setRequired(false).setMinValue(0).setMaxValue(60))
  .addUserOption(opt => opt.setName('user').setDescription('Admin/debug-summary user').setRequired(false));

async function buildConfigPage(
  interaction: ChatInputCommandInteraction | ButtonInteraction,
  page: number
): Promise<{ embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] }> {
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
          name: 'Reminders & Sessions',
          value: [
            `Task-start reminder delay: ${config.reminderDelayMinutes} min`,
            `Session policy: ${config.sessionPolicy?.minMinutes ?? 10}–${config.sessionPolicy?.maxMinutes ?? 300} min (archived)`,
            `Error-log admin: ${config.adminUserId ?? 'not set'}`,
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
          ? calendars
              .map(([label, cal]) => `**${label}** — <@${cal.userId}>\nCalendar: \`${cal.calendarId}\``)
              .join('\n\n')
          : 'No Google Calendars configured yet. Use `/calendar add` to link one.'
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
          : 'No Notion databases connected yet. Use `/notion connect` to add one.'
      )
      .setFooter({ text: `Page 3 / ${PAGE_COUNT} • /config` });
  }

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`config_page:${(safePage - 1 + PAGE_COUNT) % PAGE_COUNT}`)
      .setLabel('Previous')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`config_page:${(safePage + 1) % PAGE_COUNT}`)
      .setLabel('Next')
      .setStyle(ButtonStyle.Primary)
  );
  return { embeds: [embed], components: [row] };
}

export async function handleConfigPageButton(interaction: ButtonInteraction): Promise<void> {
  const page = Number(interaction.customId.split(':')[1]) || 0;
  await interaction.update(await buildConfigPage(interaction, page));
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const action = interaction.options.getString('action');
    if (action && action !== 'show') {
      await executeConfig(interaction, action);
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    await interaction.editReply(await buildConfigPage(interaction, 0));
  } catch (error) {
    console.error('Error in /config command:', error);
    await logError(error instanceof Error ? error : new Error(String(error)), 'Config Command', false);
    if (interaction.replied || interaction.deferred) {
      await interaction.editReply({ content: 'An error occurred while handling configuration.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: 'An error occurred while handling configuration.', ephemeral: true }).catch(() => undefined);
    }
  }
}
