import {
  ChatInputCommandInteraction,
  EmbedBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import {
  FEATURE_FLAGS,
  getGuildFeatureFlags,
  setFeatureEnabled,
  type FeatureFlagName,
} from '../utils/featureFlags';

export const data = new SlashCommandBuilder()
  .setName('feature-flags')
  .setDescription('List or toggle Pact features for this server')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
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
      .setDescription('Enable or disable the selected feature')
      .setRequired(false)
  );

function statusLines(flags: ReturnType<typeof getGuildFeatureFlags>): string {
  return FEATURE_FLAGS.map(
    flag => `${flags[flag.name] ? '✅' : '⛔'} **${flag.label}** — ${flag.description}`
  ).join('\n');
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await interaction.deferReply({ ephemeral: true });

    if (!interaction.guildId) {
      await interaction.editReply({ content: 'This command can only be used in a server.' });
      return;
    }

    const feature = interaction.options.getString('feature') as FeatureFlagName | null;
    const enabled = interaction.options.getBoolean('enabled');

    if (!feature) {
      const flags = getGuildFeatureFlags(interaction.guildId);
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x5865f2)
            .setTitle('Feature Flags')
            .setDescription(statusLines(flags)),
        ],
      });
      return;
    }

    const flag = FEATURE_FLAGS.find(item => item.name === feature);
    if (!flag) {
      await interaction.editReply({ content: 'Unknown feature.' });
      return;
    }

    if (enabled === null) {
      const flags = getGuildFeatureFlags(interaction.guildId);
      await interaction.editReply({
        content: `**${flag.label}**: ${flags[feature] ? '✅ enabled' : '⛔ disabled'}\n${flag.description}`,
      });
      return;
    }

    const state = setFeatureEnabled(interaction.guildId, feature, enabled);
    await interaction.editReply({
      content: `✅ **${flag.label}** is now ${state[feature] ? 'enabled' : 'disabled'} for this server.`,
    });
    console.log(`🔧 ${interaction.user.id} toggled ${feature} to ${enabled} in guild ${interaction.guildId}`);
  } catch (error) {
    console.error('Error executing feature-flags command:', error);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: '❌ Failed to update the feature flag.' }).catch(() => undefined);
    } else {
      await interaction.reply({ content: '❌ Failed to update the feature flag.', ephemeral: true }).catch(() => undefined);
    }
  }
}
