import {
  ChatInputCommandInteraction,
  EmbedBuilder,
  SlashCommandBuilder,
} from 'discord.js';
import { getDateKeyInTimeZone, getUserTimeZone } from '../utils/timezone';
import {
  getWeekStartKey,
  getWeeklyPlan,
  parsePlanItems,
  saveWeeklyPlan,
} from '../services/selfRegulationService';

export const data = new SlashCommandBuilder()
  .setName('weekly')
  .setDescription('Set or view your weekly STOP / START / CONTINUE self-regulation plan')
  .addSubcommand(sub =>
    sub
      .setName('plan')
      .setDescription('Set this week\'s plan (each section needs at least one item; separate items with commas or semicolons)')
      .addStringOption(opt =>
        opt.setName('stop').setDescription('What to STOP doing').setRequired(true).setMaxLength(500)
      )
      .addStringOption(opt =>
        opt.setName('start').setDescription('What to START doing').setRequired(true).setMaxLength(500)
      )
      .addStringOption(opt =>
        opt.setName('continue').setDescription('What to CONTINUE doing').setRequired(true).setMaxLength(500)
      )
  )
  .addSubcommand(sub =>
    sub.setName('show').setDescription('Show this week\'s STOP / START / CONTINUE plan')
  );

function planEmbed(weekStart: string, stop: string[], start: string[], continueItems: string[]): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('Weekly STOP / START / CONTINUE')
    .setDescription(`Week starting **${weekStart}** (Monday)`)
    .addFields(
      { name: '🛑 STOP', value: stop.map(item => `• ${item}`).join('\n').slice(0, 1024) },
      { name: '▶️ START', value: start.map(item => `• ${item}`).join('\n').slice(0, 1024) },
      { name: '🔁 CONTINUE', value: continueItems.map(item => `• ${item}`).join('\n').slice(0, 1024) }
    );
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });
      return;
    }
    const sub = interaction.options.getSubcommand();
    const userId = interaction.user.id;
    const guildId = interaction.guildId;
    const timezone = await getUserTimeZone(userId, guildId);
    const weekStart = getWeekStartKey(getDateKeyInTimeZone(new Date(), timezone));

    if (sub === 'plan') {
      const stop = parsePlanItems(interaction.options.getString('stop', true));
      const start = parsePlanItems(interaction.options.getString('start', true));
      const continueItems = parsePlanItems(interaction.options.getString('continue', true));
      const missing = [
        stop.length === 0 ? 'STOP' : null,
        start.length === 0 ? 'START' : null,
        continueItems.length === 0 ? 'CONTINUE' : null,
      ].filter(Boolean);
      if (missing.length > 0) {
        await interaction.reply({
          content: `❌ Each section needs at least one element. Missing: ${missing.join(', ')}.`,
          ephemeral: true,
        });
        return;
      }
      await saveWeeklyPlan(userId, guildId, weekStart, stop, start, continueItems);
      await interaction.reply({ embeds: [planEmbed(weekStart, stop, start, continueItems)] });
      return;
    }

    if (sub === 'show') {
      const plan = await getWeeklyPlan(userId, guildId, weekStart);
      if (!plan) {
        await interaction.reply({
          content: `No plan set for week starting ${weekStart}. Use \`/weekly plan\`.`,
          ephemeral: true,
        });
        return;
      }
      await interaction.reply({
        embeds: [planEmbed(plan.weekStart, plan.stop, plan.start, plan.continue)],
        ephemeral: true,
      });
      return;
    }

    await interaction.reply({ content: 'Unknown subcommand.', ephemeral: true });
  } catch (error) {
    console.error('Error in /weekly command:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'An error occurred while handling your weekly plan.', ephemeral: true }).catch(() => undefined);
    } else {
      await interaction.reply({ content: 'An error occurred while handling your weekly plan.', ephemeral: true }).catch(() => undefined);
    }
  }
}
