import {
  ChannelType,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { execute as executeConfig } from '../services/configView';
import { execute as executeSetup } from '../services/setupView';
import { execute as executeCalendar } from '../services/calendarView';
import { logError } from '../utils/errorLogger';

export const data = new SlashCommandBuilder()
  .setName('config')
  .setDescription('View or edit bot configuration, setup, and calendar (Admin only)')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand(sub => sub.setName('show').setDescription('Show current configuration'))
  .addSubcommand(sub =>
    sub
      .setName('ai')
      .setDescription('Edit AI chatbot configuration')
      .addBooleanOption(opt => opt.setName('enabled').setDescription('Enable or disable the AI chatbot').setRequired(false))
      .addStringOption(opt => opt.setName('model').setDescription('Main chat model ID').setRequired(false))
      .addStringOption(opt => opt.setName('decision_model').setDescription('Decision model ID').setRequired(false))
      .addIntegerOption(opt => opt.setName('history_limit').setDescription('Recent messages read (1-100)').setRequired(false).setMinValue(1).setMaxValue(100))
      .addIntegerOption(opt => opt.setName('follow_up_messages').setDescription('Messages considered after a ping (0-100)').setRequired(false).setMinValue(0).setMaxValue(100))
      .addStringOption(opt =>
        opt
          .setName('reasoning')
          .setDescription('Reasoning effort')
          .setRequired(false)
          .addChoices(
            { name: 'Off', value: 'off' },
            { name: 'Low', value: 'low' },
            { name: 'Medium', value: 'medium' },
            { name: 'High', value: 'high' }
          )
      )
      .addIntegerOption(opt => opt.setName('max_tokens').setDescription('Maximum completion tokens (64-8192)').setRequired(false).setMinValue(64).setMaxValue(8192))
  )
  .addSubcommand(sub =>
    sub
      .setName('reminder')
      .setDescription('Edit the task-start voice reminder delay')
      .addIntegerOption(opt => opt.setName('delay_minutes').setDescription('Minutes after task start (0-60)').setRequired(true).setMinValue(0).setMaxValue(60))
  )
  .addSubcommand(sub =>
    sub
      .setName('admin')
      .setDescription('Set the Discord user ID that receives error-log DMs')
      .addUserOption(opt => opt.setName('user').setDescription('Admin user').setRequired(true))
  )
  .addSubcommand(sub =>
    sub
      .setName('debug-summary')
      .setDescription('Manually generate a daily summary for testing')
      .addUserOption(opt =>
        opt.setName('user').setDescription('User to generate summary for (leave empty for yourself)').setRequired(false)
      )
  )
  .addSubcommand(sub => sub.setName('shutdown').setDescription('Gracefully shut down the bot'))
  .addSubcommand(sub =>
    sub
      .setName('setup')
      .setDescription('Configure the focus voice channel and session log channel')
      .addChannelOption(option =>
        option
          .setName('voice_channel')
          .setDescription('The voice channel to monitor for focus sessions')
          .addChannelTypes(ChannelType.GuildVoice)
          .setRequired(true)
      )
      .addChannelOption(option =>
        option
          .setName('log_channel')
          .setDescription('Text channel or thread for session logs (leave empty to use current channel/thread)')
          .addChannelTypes(
            ChannelType.GuildText,
            ChannelType.GuildAnnouncement,
            ChannelType.AnnouncementThread,
            ChannelType.PublicThread,
            ChannelType.PrivateThread
          )
          .setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('calendar-add')
      .setDescription('Link a Google Calendar to a Discord user')
      .addStringOption(option =>
        option.setName('calendar_id').setDescription('Google Calendar ID (e.g., example@group.calendar.google.com)').setRequired(true)
      )
      .addUserOption(option =>
        option.setName('user').setDescription('Discord user to link this calendar to').setRequired(true)
      )
      .addStringOption(option =>
        option.setName('label').setDescription('Label for this calendar (e.g., "work", "personal")').setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('calendar-remove')
      .setDescription('Unlink a calendar from a user')
      .addUserOption(option =>
        option.setName('user').setDescription('Discord user to unlink calendar from').setRequired(true)
      )
      .addStringOption(option =>
        option.setName('label').setDescription('Calendar label to remove').setRequired(true)
      )
  )
  .addSubcommand(sub => sub.setName('calendar-list').setDescription('List all configured calendars for this server'))
  .addSubcommand(sub => sub.setName('calendar-auth').setDescription('Get Google Calendar authorization URL'));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const sub = interaction.options.getSubcommand();
    if (sub === 'setup') {
      await executeSetup(interaction);
    } else if (sub === 'calendar-add') {
      await executeCalendar(interaction, 'add');
    } else if (sub === 'calendar-remove') {
      await executeCalendar(interaction, 'remove');
    } else if (sub === 'calendar-list') {
      await executeCalendar(interaction, 'list');
    } else if (sub === 'calendar-auth') {
      await executeCalendar(interaction, 'auth');
    } else {
      await executeConfig(interaction, sub);
    }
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
