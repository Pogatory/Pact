import { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import { execute as executeProgress } from '../services/progressView';
import { execute as executeStats } from '../services/statsView';
import { execute as executeAccountability } from '../services/accountabilityView';
import { execute as executeLockdown } from '../services/lockdownView';
import { execute as executeServerInfo } from '../services/serverInfoView';
import { logError } from '../utils/errorLogger';

export const data = new SlashCommandBuilder()
  .setName('status')
  .setDescription('View your progress, stats, accountability, lockdown, and server status')
  .addSubcommand(sub =>
    sub
      .setName('today')
      .setDescription('View today\'s task progress')
      .addUserOption(option =>
        option.setName('user').setDescription('User whose progress to view (defaults to yourself)').setRequired(false)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('stats')
      .setDescription('View focus statistics and session history')
      .addUserOption(option =>
        option.setName('user').setDescription('User to view stats for (defaults to yourself)').setRequired(false)
      )
      .addIntegerOption(option =>
        option.setName('days').setDescription('Days for global stats (default 30)').setRequired(false).setMinValue(7).setMaxValue(90)
      )
  )
  .addSubcommand(sub =>
    sub
      .setName('partners')
      .setDescription('Show your accountability partners and pending requests')
  )
  .addSubcommand(sub =>
    sub
      .setName('invite')
      .setDescription('Ask another user to be your accountability partner (via DM)')
      .addUserOption(opt => opt.setName('user').setDescription('The user to invite').setRequired(true))
  )
  .addSubcommand(sub =>
    sub
      .setName('remove')
      .setDescription('Remove an accountability partner link')
      .addUserOption(opt => opt.setName('user').setDescription('The partner to remove').setRequired(true))
  )
  .addSubcommand(sub =>
    sub
      .setName('accountability')
      .setDescription('Configure your accountability conditions')
      .addBooleanOption(opt => opt.setName('enabled').setDescription('Enable or disable accountability notifications').setRequired(false))
      .addIntegerOption(opt =>
        opt.setName('completion_threshold').setDescription('Minimum daily task completion percentage (0-100)').setRequired(false).setMinValue(0).setMaxValue(100)
      )
      .addIntegerOption(opt =>
        opt.setName('start_grace_minutes').setDescription('Minutes after a task starts before a not-started alert').setRequired(false).setMinValue(0).setMaxValue(1440)
      )
      .addStringOption(opt =>
        opt.setName('daily_check_time').setDescription('Local time for daily completion-rate check (HH:MM, default 20:00)').setRequired(false)
      )
      .addBooleanOption(opt => opt.setName('notify_not_started').setDescription('Notify when a scheduled task has not been started').setRequired(false))
      .addBooleanOption(opt => opt.setName('notify_completion_rate').setDescription('Notify when daily completion rate is below target').setRequired(false))
      .addBooleanOption(opt => opt.setName('notify_habit_missed').setDescription('Notify when a custom habit deadline is missed').setRequired(false))
  )
  .addSubcommand(sub =>
    sub.setName('accountability-status').setDescription('Show your accountability settings, partners, and lockdown state')
  )
  .addSubcommand(sub =>
    sub
      .setName('lockdown')
      .setDescription('Start, stop, or check emergency lockdown mode')
      .addStringOption(opt =>
        opt
          .setName('action')
          .setDescription('What to do')
          .setRequired(true)
          .addChoices(
            { name: 'Start', value: 'start' },
            { name: 'Stop', value: 'stop' },
            { name: 'Status', value: 'status' }
          )
      )
      .addStringOption(opt =>
        opt.setName('duration').setDescription('How long (for start), e.g. 2h, 90m, 1d').setRequired(false)
      )
  )
  .addSubcommand(sub => sub.setName('server').setDescription('Show information about this Discord server and bot permissions'));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const sub = interaction.options.getSubcommand();
    if (sub === 'today') {
      await executeProgress(interaction);
    } else if (sub === 'stats') {
      await executeStats(interaction);
    } else if (sub === 'partners') {
      await executeAccountability(interaction, 'partners');
    } else if (sub === 'invite') {
      await executeAccountability(interaction, 'invite');
    } else if (sub === 'remove') {
      await executeAccountability(interaction, 'remove');
    } else if (sub === 'accountability') {
      await executeAccountability(interaction, 'config');
    } else if (sub === 'accountability-status') {
      await executeAccountability(interaction, 'status');
    } else if (sub === 'lockdown') {
      const action = interaction.options.getString('action', true);
      if (action === 'start' && !interaction.options.getString('duration')) {
        await interaction.reply({ content: 'Provide a duration, e.g. `2h`, `90m`, `1d`.', ephemeral: true });
        return;
      }
      await executeLockdown(interaction, action);
    } else if (sub === 'server') {
      await executeServerInfo(interaction);
    } else {
      await interaction.reply({ content: 'Unknown status subcommand.', ephemeral: true });
    }
  } catch (error) {
    console.error('Error in /status command:', error);
    await logError(error instanceof Error ? error : new Error(String(error)), 'Status Command', false);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'An error occurred while handling status.', ephemeral: true }).catch(() => undefined);
    } else {
      await interaction.reply({ content: 'An error occurred while handling status.', ephemeral: true }).catch(() => undefined);
    }
  }
}
