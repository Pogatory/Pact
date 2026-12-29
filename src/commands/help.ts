import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from 'discord.js';

const SECTIONS: Array<{ name: string; value: string }> = [
  {
    name: 'Focus sessions',
    value: [
      '`/session finish [image]` — complete active session (optional proof)',
      '`/session stop [reason]` — stop active session',
      '`/session break` — take a Flowmodoro break',
      '`/session task` — link active session to a calendar task',
      '`/session upload image:<file>` — add/replace proof on latest session',
      '`/session modify time:<HH:MM>` — adjust latest session end time',
      '`/progress [user]` — today\'s task progress',
      '`/stats [user] [days]` — focus statistics and charts',
    ].join('\n'),
  },
  {
    name: 'Habits & tokens',
    value: [
      '`/habits submit image:<file>` — daily habit submission + gacha (proof checked by AI)',
      '`/habits config [early_time] [late_time]` — submission windows + gacha/late rules',
      '`/habits toggle|add|list|complete|remove` — custom habit tracker with streaks',
      '`/tokens view` — token balance, history, and gacha rates',
      '`/tokens spend amount:<n> [reason:<text>]` — spend tokens on rewards',
    ].join('\n'),
  },
  {
    name: 'Notes, accountability & lockdown',
    value: [
      '`/notes add content:<text> [reminder] [update] [priority]` — add a note',
      '`/notes list [include_cleared]` — visible compiled note list',
      '`/notes edit id:<n> ...` / `complete` / `delete` / `clear-completed`',
      '`/accountability invite|partners|remove|config|status` — partner alerts',
      '`/lockdown start duration:<2h>` / `stop` / `status` — stricter mode',
      '`/justify reason:<text>` — explain recent calendar changes',
    ].join('\n'),
  },
  {
    name: 'Personal settings',
    value: [
      '`/settings timezone [timezone] [reset]` — show or set your timezone',
      '`/settings channel channel:#channel` — personal notification channel',
      '`/settings summary [time] [timezone] [dm]` — show or configure daily summary',
    ].join('\n'),
  },
  {
    name: 'Administration & help',
    value: [
      '`/setup voice_channel:#channel log_channel:#channel` — server setup',
      '`/calendar add|remove|list|auth` — Google Calendar management',
      '`/config show|ai|reminder|session-policy|admin` — bot configuration (Admin)',
      '`/config feature feature:<name> enabled:<bool>` — server feature toggles (Admin)',
      '`/config debug-summary [user]` — test daily summary (Admin)',
      '`/config shutdown` — gracefully stop the bot (Admin)',
      '`/server-info` — server information and bot permissions',
      '`/help` — show this help message',
      'Ping the bot with a question to ask the AI chatbot about features and setup.',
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
