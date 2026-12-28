import { SlashCommandBuilder, ChatInputCommandInteraction, PermissionFlagsBits } from 'discord.js';
import { setFeatureEnabled } from '../utils/featureFlags';

export const data = new SlashCommandBuilder()
  .setName('feature-flags')
  .setDescription('Toggle reminder and justification features for this server')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addStringOption(option =>
    option
      .setName('feature')
      .setDescription('Which feature to toggle')
      .setRequired(true)
      .addChoices(
        { name: 'Voice reminder', value: 'voiceReminderEnabled' },
        { name: 'Task change justifications', value: 'calendarJustificationsEnabled' }
      )
  )
  .addBooleanOption(option =>
    option
      .setName('enabled')
      .setDescription('Enable or disable the selected feature')
      .setRequired(true)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await interaction.deferReply({ ephemeral: true });

    if (!interaction.guildId) {
      await interaction.editReply({ content: 'This command can only be used in a server.' });
      return;
    }

    const feature = interaction.options.getString('feature', true) as 'voiceReminderEnabled' | 'calendarJustificationsEnabled';
    const enabled = interaction.options.getBoolean('enabled', true);

    const state = setFeatureEnabled(interaction.guildId, feature, enabled);
    const label = feature === 'voiceReminderEnabled' ? 'voice reminder' : 'task change justification';

    await interaction.editReply({
      content: `✅ ${label} is now ${enabled ? 'enabled' : 'disabled'} for this server.`,
    });

    console.log(`🔧 ${interaction.user.id} toggled ${feature} to ${enabled} in guild ${interaction.guildId}`);
  } catch (error) {
    console.error('Error executing feature-flags command:', error);
    if (interaction.deferred) {
      await interaction.editReply({ content: '❌ Failed to update the feature flag.' });
    } else {
      await interaction.reply({ content: '❌ Failed to update the feature flag.', ephemeral: true });
    }
  }
}
