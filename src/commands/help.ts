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
    name: 'Status',
    value: [
      '`/status today [user]` — today\'s task progress',
      '`/status stats [user] [days]` — focus statistics and history',
      '`/status partners` / `invite` / `remove` — accountability partners',
      '`/status accountability` / `accountability-status` — accountability settings',
      '`/status lockdown action:<start|stop|status> [duration]` — strict mode',
      '`/status server` — server info and bot permissions',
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
    name: 'Settings (personal)',
    value: [
      '`/settings timezone` — show/set your timezone',
      '`/settings channel` — channel/thread for personal notifications',
      '`/settings summary` — daily summary time, channel, and DM delivery',
      '`/settings productivity` — weekly productivity thresholds',
      '`/settings flags` — list/toggle personal feature flags (habits, voice reminder, etc.)',
      '`/settings notion-connect|notion-disconnect|notion-list` — Notion task source',
    ].join('\n'),
  },
  {
    name: 'Administration',
    value: [
      '`/config show|ai|reminder|admin|debug-summary|shutdown` — bot configuration',
      '`/config setup` — set focus voice channel and session log channel',
      '`/config calendar-add|calendar-remove|calendar-list|calendar-auth` — Google Calendar',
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
      .setFooter({ text: 'Feature flags and habit tracking are off by default — opt in with /settings flags.' })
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
