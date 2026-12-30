import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from 'discord.js';

const SECTIONS: Array<{ name: string; value: string }> = [
  {
    name: 'Focus sessions',
    value: [
      '`/session finish [image]` — complete active session (optional proof)',
      '`/session stop [reason]` — stop active session',
      '`/session break` — take a Flowmodoro break',
      '`/session task` — link active session to a task',
      '`/session upload image:<file>` — add/replace proof on latest session',
      '`/session modify time:<HH:MM>` — adjust latest session end time',
      '`/progress [user]` — today\'s task progress',
      '`/stats [user] [days]` — focus statistics and charts',
    ].join('\n'),
  },
  {
    name: 'Habits & weekly self-regulation',
    value: [
      '`/habits toggle|add|edit|list|complete|remove` — custom habit tracker with streaks, deadlines, and optional proof',
      '`/habits complete name:<text> [proof]` — complete by name instead of ID (ID options support search/autocomplete)',
      'Weekly productivity review includes a STOP / START / CONTINUE button; each section needs at least one item or you get pinged the next day',
    ].join('\n'),
  },
  {
    name: 'Notes, accountability & lockdown',
    value: [
      '`/notes add content:<text> [reminder] [priority]` — add a note',
      '`/notes list [include_cleared]` — visible compiled note list',
      '`/notes edit id:<n> ...` / `complete` / `delete` / `clear-completed` (IDs support search/autocomplete)',
      '`/accountability invite|partners|remove|config|status` — partner alerts',
      '`/lockdown start duration:<2h>` / `stop` / `status` — stricter mode',
      '`/justify reason:<text>` — explain recent calendar changes',
    ].join('\n'),
  },
  {
    name: 'Personal settings',
    value: [
      '`/settings timezone [timezone] [reset]` — show or set your timezone',
      '`/settings channel channel:#channel-or-thread` — personal notification channel or thread',
      '`/settings summary [time] [timezone] [dm] [channel]` — daily summary time, delivery, and channel/thread',
      '`/settings productivity [mode] [percent] [stdev_multiplier]` — weekly review thresholds',
    ].join('\n'),
  },
  {
    name: 'Administration & help',
    value: [
      '`/setup voice_channel:#voice log_channel:#channel-or-thread` — server setup (focus voice channel must be a voice channel)',
      '`/calendar add|remove|list|auth` — Google Calendar management',
      '`/notion connect|disconnect|list` — read-only Notion calendar task source',
      '`/config show|ai|reminder|session-policy|admin` — bot configuration (Admin)',
      '`/feature-flags [feature] [enabled]` — list or toggle your personal features (off by default)',
      '`/config debug-summary [user]` — test daily summary (Admin)',
      '`/config shutdown` — gracefully stop the bot (Admin)',
      '`/server-info` — server information and bot permissions',
      '`/help` — show this help message',
      'Ping the bot to ask about features, your stats, notes, habits, and setup.',
    ].join('\n'),
  },
];

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Show Pact commands and features');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('Pact Help')
      .setDescription('Here are the main commands. Ping the bot for AI help with how Pact works.')
      .setTimestamp();

    for (const section of SECTIONS) {
      embed.addFields({ name: section.name, value: section.value.slice(0, 1024), inline: false });
    }

    await interaction.reply({ embeds: [embed], ephemeral: true });
  } catch (error) {
    console.error('Error in /help command:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'An error occurred while showing help.', ephemeral: true }).catch(() => undefined);
    } else {
      await interaction.reply({ content: 'An error occurred while showing help.', ephemeral: true });
    }
  }
}
