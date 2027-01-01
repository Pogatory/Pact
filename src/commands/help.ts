import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder, MessageFlags } from 'discord.js';

const SECTIONS: Array<{ name: string; value: string }> = [
  {
    name: 'Focus sessions',
    value: [
      '`/finish [image]` — complete active session',
      '`/focus start|break|finish|stop` — run a focus session, including from DMs (enable DM focus sessions in `/settings`)',
      '`/upload image` — add/replace screenshot for last completed session',
      '`/link` — link active session to a calendar/Notion task',
      '`/justify reason` — explain recent calendar task changes',
    ].join('\n'),
  },
  {
    name: 'Interfaces',
    value: [
      '`/status [user]` — multipage progress, accountability/lockdown, and server overview with action buttons',
      '`/config` — admin multipage configuration with edit buttons/forms',
      '`/settings` — personal settings, feature flags, and Notion connections with edit buttons/forms',
      '`/habits` — habit tracker interface with add/edit/complete/remove forms',
      '`/prebuilt` — configure prebuilt habits (heart coherence, environment optimization)',
      '`/notes` — notes interface with add/edit/complete/delete buttons',
    ].join('\n'),
  },
  {
    name: 'Other commands',
    value: [
      '`/stats [user] [days]` — focus statistics and history',
      '`/shutdown` — gracefully shut down the bot (admin)',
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
      .setFooter({ text: 'Feature flags and habit tracking are off by default — enable them in /settings.' })
      .setTimestamp();

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  } catch (error) {
    console.error('Error executing help command:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'An error occurred while showing help.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
    } else {
      await interaction.reply({ content: 'An error occurred while showing help.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
    }
  }
}
