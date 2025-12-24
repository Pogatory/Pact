import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  EmbedBuilder,
} from 'discord.js';

// Same gacha rates as submit command: 65% 0, 25% 1, 9.4% 2, 0.6% 10
function rollTokens(): number {
  const rand = Math.random() * 100;
  if (rand < 65) return 0;
  if (rand < 90) return 1; // 65 + 25
  if (rand < 99.4) return 2; // 90 + 9.4
  return 10; // 0.6%
}

export const data = new SlashCommandBuilder()
  .setName('debug-gacha')
  .setDescription('Test gacha rolls without animation (for debugging)')
  .addIntegerOption(option =>
    option
      .setName('rolls')
      .setDescription('Number of test rolls to perform')
      .setRequired(false)
      .setMinValue(1)
      .setMaxValue(10000)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    const numRolls = interaction.options.getInteger('rolls') || 1;

    // Perform rolls
    const results = new Map<number, number>([
      [0, 0],
      [1, 0],
      [2, 0],
      [10, 0],
    ]);

    for (let i = 0; i < numRolls; i++) {
      const tokens = rollTokens();
      results.set(tokens, (results.get(tokens) || 0) + 1);
    }

    // Calculate percentages
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('🎲 Gacha Debug Results')
      .setDescription(`Performed **${numRolls}** roll${numRolls !== 1 ? 's' : ''}`)
      .addFields(
        {
          name: '0 Tokens',
          value: `${results.get(0)} (${((results.get(0)! / numRolls) * 100).toFixed(2)}%)\nExpected: 65%`,
          inline: true,
        },
        {
          name: '1 Token',
          value: `${results.get(1)} (${((results.get(1)! / numRolls) * 100).toFixed(2)}%)\nExpected: 25%`,
          inline: true,
        },
        {
          name: '2 Tokens',
          value: `${results.get(2)} (${((results.get(2)! / numRolls) * 100).toFixed(2)}%)\nExpected: 9.4%`,
          inline: true,
        },
        {
          name: '10 Tokens',
          value: `${results.get(10)} (${((results.get(10)! / numRolls) * 100).toFixed(2)}%)\nExpected: 0.6%`,
          inline: true,
        }
      )
      .setTimestamp()
      .setFooter({ text: 'Use more rolls for more accurate percentages' });

    // Calculate average tokens per roll
    const totalTokens = 
      (results.get(0)! * 0) + 
      (results.get(1)! * 1) + 
      (results.get(2)! * 2) + 
      (results.get(10)! * 10);
    const averageTokens = totalTokens / numRolls;

    embed.addFields({
      name: '📊 Statistics',
      value: 
        `Total Tokens: ${totalTokens}\n` +
        `Average per Roll: ${averageTokens.toFixed(3)}\n` +
        `Expected Average: 0.596`,
      inline: false,
    });

    await interaction.reply({ embeds: [embed], ephemeral: true });

  } catch (error) {
    console.error('Error executing debug-gacha command:', error);
    await interaction.reply({
      content: '❌ An error occurred while testing gacha rolls.',
      ephemeral: true,
    });
  }
}
