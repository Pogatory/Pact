import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  EmbedBuilder,
} from 'discord.js';
import { getDb } from '../database/db';

export const data = new SlashCommandBuilder()
  .setName('spend-tokens')
  .setDescription('Spend your tokens on rewards')
  .addIntegerOption(option =>
    option
      .setName('amount')
      .setDescription('Number of tokens to spend')
      .setRequired(true)
      .setMinValue(1)
  )
  .addStringOption(option =>
    option
      .setName('reason')
      .setDescription('What are you spending tokens on?')
      .setRequired(false)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({
        content: '❌ This command can only be used in a server!',
        ephemeral: true,
      });
      return;
    }

    const userId = interaction.user.id;
    const guildId = interaction.guildId;
    const amount = interaction.options.getInteger('amount', true);
    const reason = interaction.options.getString('reason') || 'No reason specified';

    const db = getDb();

    // Get current token balance
    const tokenData: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT tokens FROM user_tokens WHERE user_id = ? AND guild_id = ?',
        [userId, guildId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    const currentTokens = tokenData?.tokens || 0;

    if (currentTokens < amount) {
      await interaction.reply({
        content: `❌ Insufficient tokens! You have **${currentTokens}** token${currentTokens !== 1 ? 's' : ''} but tried to spend **${amount}**.`,
        ephemeral: true,
      });
      return;
    }

    // Deduct tokens
    await new Promise<void>((resolve, reject) => {
      db.run(
        'UPDATE user_tokens SET tokens = tokens - ? WHERE user_id = ? AND guild_id = ?',
        [amount, userId, guildId],
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });

    // Log the spending
    await new Promise<void>((resolve, reject) => {
      db.run(
        `INSERT INTO token_spending 
         (user_id, guild_id, amount, reason, spent_at)
         VALUES (?, ?, ?, ?, ?)`,
        [userId, guildId, amount, reason, new Date().toISOString()],
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });

    const newBalance = currentTokens - amount;

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('💸 Tokens Spent')
      .setDescription(`<@${userId}> spent some tokens!`)
      .addFields(
        { name: '💰 Amount Spent', value: `${amount} token${amount !== 1 ? 's' : ''}`, inline: true },
        { name: '🪙 Remaining', value: `${newBalance} token${newBalance !== 1 ? 's' : ''}`, inline: true },
        { name: '📝 Reason', value: reason, inline: false }
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: false });
    console.log(`💸 ${interaction.user.username} spent ${amount} tokens: ${reason}`);

  } catch (error) {
    console.error('Error executing spend-tokens command:', error);
    await interaction.reply({
      content: '❌ An error occurred while spending your tokens.',
      ephemeral: true,
    });
  }
}
