import { ChatInputCommandInteraction, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import {
  addEnvironmentExample,
  clearEnvironmentExamples,
  describeHeartCoherence,
  enableHeartCoherenceHabit,
  envWindowMinutes,
  getEnvironmentHabit,
  getHeartCoherenceHabit,
  setEnvironmentMode,
  setEnvironmentWindow,
} from '../services/prebuiltHabitService';
import { parseHabitConfig } from '../services/customHabitService';
import { isFeatureEnabled } from '../utils/featureFlags';

export const data = new SlashCommandBuilder()
  .setName('prebuilt')
  .setDescription('Configure prebuilt habits (heart coherence, environment optimization)')
  .addSubcommand(sub => sub.setName('status').setDescription('Show current prebuilt habit settings'))
  .addSubcommand(sub =>
    sub
      .setName('heart')
      .setDescription('Configure the heart coherence habit')
      .addStringOption(opt => opt.setName('time').setDescription('Join time HH:MM (in your timezone)').setRequired(true))
      .addChannelOption(opt => opt.setName('channel').setDescription('Voice channel to join').setRequired(true))
      .addBooleanOption(opt => opt.setName('mp3').setDescription('Play the heart coherence mp3 (default true)').setRequired(false))
      .addIntegerOption(opt => opt.setName('window').setDescription('Minutes after the join time the habit still counts (default 60)').setRequired(false).setMinValue(1).setMaxValue(240))
  )
  .addSubcommand(sub =>
    sub
      .setName('env-example')
      .setDescription('Add an example photo of your optimized working environment')
      .addAttachmentOption(opt => opt.setName('photo').setDescription('Example photo').setRequired(true))
      .addStringOption(opt => opt.setName('instructions').setDescription('What the AI should look for (e.g. no phones, water bottle)').setRequired(false))
  )
  .addSubcommand(sub =>
    sub
      .setName('env-mode')
      .setDescription('Choose when the environment photo is required')
      .addStringOption(opt =>
        opt
          .setName('mode')
          .setDescription('Require a photo before every session, or only the first session of the day')
          .setRequired(true)
          .addChoices(
            { name: 'Every session', value: 'every' },
            { name: 'First session of the day', value: 'daily' }
          )
      )
      .addIntegerOption(opt => opt.setName('window').setDescription('Minutes allowed to submit the photo (default 10)').setRequired(false).setMinValue(1).setMaxValue(120))
  )
  .addSubcommand(sub => sub.setName('env-clear').setDescription('Remove all environment example photos'));

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: '❌ Prebuilt habits are configured per server. Use this in a server.', flags: MessageFlags.Ephemeral });
      return;
    }
    const userId = interaction.user.id;
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand();

    if (sub === 'status') {
      const heart = await getHeartCoherenceHabit(userId, guildId);
      const env = await getEnvironmentHabit(userId, guildId);
      const envConfig = env ? (parseHabitConfig(env) as any) : null;
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('🧩 Prebuilt Habits')
        .addFields(
          {
            name: 'Heart coherence',
            value: heart ? describeHeartCoherence(heart) : 'disabled — enable the heart coherence flag in `/settings`',
          },
          {
            name: 'Environment optimization',
            value: env
              ? `Mode: ${envConfig?.mode === 'every' ? 'every session' : 'first session of the day'} • Examples: ${(envConfig?.examples ?? []).length} • Window: ${envWindowMinutes(envConfig ?? { mode: 'daily', examples: [] })}m`
              : 'disabled — enable the environment optimization flag in `/settings`',
          }
        )
        .setFooter({ text: 'Configure with /prebuilt heart, /prebuilt env-example, /prebuilt env-mode, /prebuilt env-clear' });
      await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (sub === 'heart') {
      if (!(await isFeatureEnabled(userId, 'heartCoherenceEnabled'))) {
        await interaction.editReply({ content: '❌ Enable the **Heart coherence habit** flag in `/settings` first.' });
        return;
      }
      const timeRaw = interaction.options.getString('time', true);
      const match = timeRaw.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
      if (!match) {
        await interaction.editReply({ content: '❌ Invalid time. Use 24h HH:MM, e.g. 08:30.' });
        return;
      }
      const timeMinutes = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
      const channel = interaction.options.getChannel('channel', true);
      const mp3 = interaction.options.getBoolean('mp3') ?? true;
      const windowMinutes = interaction.options.getInteger('window') ?? undefined;
      const habit = await enableHeartCoherenceHabit(userId, guildId, {
        timeMinutes,
        voiceChannelId: channel.id,
        playMp3: mp3,
        windowMinutes,
      });
      await interaction.editReply({ content: `✅ Heart coherence habit updated.\n${describeHeartCoherence(habit)}` });
      return;
    }

    if (sub === 'env-example') {
      if (!(await isFeatureEnabled(userId, 'environmentHabitEnabled'))) {
        await interaction.editReply({ content: '❌ Enable the **Environment optimization habit** flag in `/settings` first.' });
        return;
      }
      const photo = interaction.options.getAttachment('photo', true);
      if (!(photo.contentType ?? '').startsWith('image/')) {
        await interaction.editReply({ content: '❌ The example must be an image attachment.' });
        return;
      }
      const result = await addEnvironmentExample(userId, guildId, {
        url: photo.url,
        contentType: photo.contentType,
        name: photo.name,
        instructions: interaction.options.getString('instructions')?.trim() || undefined,
      });
      await interaction.editReply({
        content: result
          ? `✅ Example photo added (${result.count} total). Photos are compared against new submissions before sessions.`
          : '❌ Environment habit is not enabled yet.',
      });
      return;
    }

    if (sub === 'env-mode') {
      const mode = interaction.options.getString('mode', true) === 'every' ? 'every' : 'daily';
      const ok = await setEnvironmentMode(userId, guildId, mode);
      const windowMinutes = interaction.options.getInteger('window');
      if (ok && windowMinutes !== null) await setEnvironmentWindow(userId, guildId, windowMinutes);
      await interaction.editReply({
        content: ok
          ? `✅ Environment photo required: ${mode === 'every' ? 'before every session' : 'first session of each day'}${windowMinutes !== null ? ` (within ${windowMinutes} min)` : ''}.`
          : '❌ Enable the environment optimization habit in `/settings` first.',
      });
      return;
    }

    if (sub === 'env-clear') {
      const ok = await clearEnvironmentExamples(userId, guildId);
      await interaction.editReply({ content: ok ? '✅ Environment example photos cleared.' : '❌ Environment habit is not enabled.' });
      return;
    }
  } catch (error) {
    console.error('Error in /prebuilt command:', error);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: '❌ An error occurred while updating prebuilt habits.' }).catch(() => undefined);
    } else {
      await interaction
        .reply({ content: '❌ An error occurred while updating prebuilt habits.', flags: MessageFlags.Ephemeral })
        .catch(() => undefined);
    }
  }
}
