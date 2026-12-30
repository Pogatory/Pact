import {
  ChannelType,
  ChatInputCommandInteraction,
  SlashCommandBuilder,
} from 'discord.js';
import { execute as executeSettings } from '../services/settingsView';
import { execute as executeFlags } from '../services/featureFlagsView';
import { execute as executeNotion } from '../services/notionView';
import { FEATURE_FLAGS } from '../utils/featureFlags';
import { logError } from '../utils/errorLogger';

const SUMMARY_CHANNEL_TYPES = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.AnnouncementThread,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
] as const;

export const data = new SlashCommandBuilder()
  .setName('settings')
  .setDescription('Manage your timezone, personal channel, daily summary, feature flags, and Notion')
  .addSubcommand(sub =>
    sub
      .setName('timezone')
      .setDescription('Show or set your timezone (IANA name, e.g. America/New_York)')
      .addStringOption(opt =>
        opt.setName('timezone').setDescription('Timezone name (leave empty to show your current timezone)').setRequired(false)
      )
      .addBooleanOption(opt =>
        opt.setName('reset').setDescription('Reset your timezone to UTC').setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('channel')
      .setDescription('Set the channel or thread for personal reminders, summaries, and notifications')
      .addChannelOption(opt =>
        opt
          .setName('channel')
          .setDescription('The text channel or thread to use (leave empty to use the current channel/thread)')
          .addChannelTypes(...SUMMARY_CHANNEL_TYPES)
          .setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('summary')
      .setDescription('Show or configure your daily focus summary')
      .addStringOption(opt =>
        opt.setName('time').setDescription('Summary time in 24h HH:MM, e.g. 18:00').setRequired(false)
      )
      .addStringOption(opt =>
        opt.setName('timezone').setDescription('Timezone for the summary (defaults to your /settings timezone)').setRequired(false)
      )
      .addBooleanOption(opt =>
        opt.setName('dm').setDescription('Send summaries and reminders in private DMs instead of your personal channel').setRequired(false)
      )
      .addChannelOption(opt =>
        opt
          .setName('channel')
          .setDescription('Optional channel or thread for daily summaries')
          .addChannelTypes(...SUMMARY_CHANNEL_TYPES)
          .setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('productivity')
      .setDescription('Show or configure weekly productivity improvement thresholds')
      .addStringOption(opt =>
        opt
          .setName('mode')
          .setDescription('How the neutral "unchanged" band is calculated')
          .setRequired(false)
          .addChoices(
            { name: 'Percent of average weekly focus', value: 'percent' },
            { name: 'Standard deviation of daily focus', value: 'stdev' }
          )
      )
      .addNumberOption(opt =>
        opt
          .setName('percent')
          .setDescription('Percent threshold for unchanged (default 10)')
          .setRequired(false)
          .setMinValue(0)
          .setMaxValue(1000)
      )
      .addNumberOption(opt =>
        opt
          .setName('stdev_multiplier')
          .setDescription('Stdev multiplier for unchanged band (default 1)')
          .setRequired(false)
          .setMinValue(0.1)
          .setMaxValue(10)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('flags')
      .setDescription('List or toggle your personal Pact features (all off by default)')
      .addStringOption(option =>
        option
          .setName('feature')
          .setDescription('Feature to toggle (omit to list all feature flags)')
          .setRequired(false)
          .addChoices(...FEATURE_FLAGS.map(flag => ({ name: flag.label, value: flag.name })))
      )
      .addBooleanOption(option =>
        option
          .setName('enabled')
          .setDescription('Enable or disable the selected feature for yourself')
          .setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('notion-connect')
      .setDescription('Connect a Notion database for your tracked tasks')
      .addStringOption(opt => opt.setName('database_id').setDescription('Notion database ID or URL').setRequired(true))
      .addStringOption(opt => opt.setName('label').setDescription('Label for this database (default: default)').setRequired(false))
      .addStringOption(opt => opt.setName('date_property').setDescription('Date property name (auto-detected if omitted)').setRequired(false))
      .addStringOption(opt => opt.setName('title_property').setDescription('Title property name (auto-detected if omitted)').setRequired(false))
  )
  .addSubcommand(sub =>
    sub
      .setName('notion-disconnect')
      .setDescription('Disconnect a Notion database from your account')
      .addStringOption(opt => opt.setName('label').setDescription('Label to disconnect (default: default)').setRequired(false))
  )
  .addSubcommand(sub => sub.setName('notion-list').setDescription('List Notion databases connected in this server'));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const sub = interaction.options.getSubcommand();
    if (sub === 'flags') {
      await executeFlags(interaction);
    } else if (sub === 'notion-connect') {
      await executeNotion(interaction, 'connect');
    } else if (sub === 'notion-disconnect') {
      await executeNotion(interaction, 'disconnect');
    } else if (sub === 'notion-list') {
      await executeNotion(interaction, 'list');
    } else {
      await executeSettings(interaction, sub);
    }
  } catch (error) {
    console.error('Error in /settings command:', error);
    await logError(error instanceof Error ? error : new Error(String(error)), 'Settings Command', false);
    if (interaction.replied || interaction.deferred) {
      await interaction.editReply({ content: '❌ An error occurred while updating your settings.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ An error occurred while updating your settings.', ephemeral: true }).catch(() => undefined);
    }
  }
}
