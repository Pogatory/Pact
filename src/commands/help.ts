import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from 'discord.js';

const SECTIONS: Array<{ name: string; value: string }> = [
  {
    name: 'Focus sessions',
    value: [
      '`/break` — take a Flowmodoro break',
      '`/finish [image]` — complete active session (optional proof)',
      '`/stop [reason]` — stop active session',
      '`/task` — link active session to a calendar task',
      '`/upload image:<file>` — add proof to latest completed session',
      '`/modify-session time:<HH:MM>` — adjust latest session end time',
      '`/progress [user]` — today\'s task progress',
      '`/stats [user] [days]` — focus statistics',
    ].join('\n'),
  },
  {
    name: 'Fleeting notes',
    value: [
      '`/notes add content:<text> [reminder] [update] [priority]` — add a note',
      '`/notes list [include_cleared]` — visible compiled note list',
      '`/notes edit id:<n> ...` — edit note content/dates/priority',
      '`/notes complete id:<n>` — clear a note',
      '`/notes delete id:<n>` — delete a note',
      '`/notes clear-completed` — delete all cleared notes',
    ].join('\n'),
  },
  {
    name: 'Accountability & lockdown',
    value: [
      '`/accountability invite user:@User` — send a partner request via DM',
      '`/accountability partners` — list partners and pending requests',
      '`/accountability remove user:@User` — unlink a partner',
      '`/accountability config ...` — thresholds and alert toggles',
      '`/accountability status` — current settings and lockdown status',
      '`/lockdown start duration:<2h>` — stricter emergency mode',
      '`/lockdown stop` / `/lockdown status` — disable or inspect lockdown',
    ].join('\n'),
  },
  {
    name: 'Summaries & settings',
    value: [
      '`/summary-config time:<HH:MM> [timezone] [dm]` — configure daily summary',
      '`/personal-channel channel:#channel` — set personal notification channel',
      '`/timezone set|get|reset` — manage your timezone',
      '`/habit-config [early_time] [late_time]` — habit submission windows',
      '`/submit image:<file>` — daily habit submission + gacha',
      '`/tokens` / `/spend-tokens` — token balance and rewards',
      '`/justify reason:<text>` — explain calendar changes',
    ].join('\n'),
  },
  {
    name: 'Administration & help',
    value: [
      '`/setup voice_channel:#channel log_channel:#channel` — server setup',
      '`/calendar add|remove|list|auth` — Google Calendar management',
      '`/feature-flags feature:<name> enabled:<bool>` — server feature toggles',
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
