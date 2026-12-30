import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from 'discord.js';

const SECTIONS: Array<{ name: string; value: string }> = [
  {
    name: 'Focus sessions',
    value: [
      '`/finish [image]` — complete active session (optional proof)',
      '`/upload image` — add/replace a screenshot for your most recent completed session',
      '`/link` — link active session to a calendar/Notion task',
      '`/justify reason` — explain recent calendar task changes',
    ].join('\n'),
  },
  {
    name: 'Multipage overviews',
    value: [
      '`/status [user]` — pages for today\'s progress, accountability & lockdown, server info',
      '`/config [action]` — pages for general config, Google Calendar, and Notion connections',
    ].join('\n'),
  },
  {
    name: 'Stats & partners',
    value: [
      '`/stats [user] [days]` — focus statistics and history',
      '`/accountability invite|partners|remove|config|status` — accountability partners',
      '`/lockdown start|stop|status` — emergency lockdown mode',
    ].join('\n'),
  },
  {
    name: 'Habits & notes',
    value: [
      '`/habits add|edit|list|complete|remove` — custom habit tracker',
      '`/notes add|list|edit|complete|delete|clear-completed` — fleeting notes',
    ].join('\n'),
  },
  {
    name: 'Settings & administration',
    value: [
      '`/settings timezone|channel|summary|productivity` — personal settings',
      '`/feature-flags [feature] [enabled]` — personal feature flags (off by default)',
      '`/setup` — focus voice/log channels',
      '`/calendar add|remove|list|auth` — Google Calendar',
      '`/notion connect|disconnect|list` — Notion task source',
      '`/help` — this help menu',
    ].join('\n'),
  },
];

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Show available Pact commands and features');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('Pact Commands')
      .setDescription('Habit contracts, focus sessions, accountability, and productivity tools.')
      .addFields(SECTIONS)
      .setFooter({ text: 'Feature flags and habit tracking are off by default — opt in with /feature-flags.' })
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
  } catch (error) {
    console.error('Error executing help command:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'An error occurred while showing help.', ephemeral: true }).catch(() => undefined);
    } else {
      await interaction.reply({ content: 'An error occurred while showing help.', ephemeral: true }).catch(() => undefined);
    }
  }
}
