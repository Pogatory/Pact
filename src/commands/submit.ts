import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  EmbedBuilder,
} from 'discord.js';
import { getDb } from '../database/db';
import {
  formatDateInTimeZone,
  formatTimeInTimeZone,
  getDayBoundsInTimeZone,
  getMinutesOfDayInTimeZone,
  getUserTimeZone,
} from '../utils/timezone';

// Gacha rates: 65% 0, 25% 1, 9.4% 2, 0.6% 10
function rollTokens(): number {
  const rand = Math.random() * 100;
  if (rand < 65) return 0;
  if (rand < 90) return 1; // 65 + 25
  if (rand < 99.4) return 2; // 90 + 9.4
  return 10; // 0.6%
}

async function animateGachaRoll(interaction: ChatInputCommandInteraction): Promise<number> {
  // Roll first to determine animation path
  const tokens = rollTokens();
  
  // Common opening frames (build suspense)
  const openingFrames = [
    '🎰 Rolling...',
    '🎲 Rolling...',
    '🎯 Rolling...',
  ];

  for (const frame of openingFrames) {
    await interaction.editReply({ content: frame });
    await new Promise(resolve => setTimeout(resolve, 400));
  }

  // Different endings based on rarity
  let endingFrames: string[] = [];
  
  if (tokens === 0) {
    // Common drop - simple ending
    endingFrames = [
      '💨 Rolling...',
      '😅 Rolling...',
    ];
  } else if (tokens === 1) {
    // Uncommon - decent ending
    endingFrames = [
      '✨ Rolling...',
      '💫 Rolling...',
      '⭐ Almost...',
    ];
  } else if (tokens === 2) {
    // Rare - exciting ending
    endingFrames = [
      '✨ Rolling...',
      '💫 Rolling...',
      '⭐ Rolling...',
      '🌟 Getting close...',
      '✨ So close...',
    ];
  } else if (tokens === 10) {
    // Legendary - epic ending with more frames
    endingFrames = [
      '✨ Rolling...',
      '💫 Rolling...',
      '⭐ Rolling...',
      '🌟 Rolling...',
      '💥 Something\'s happening...',
      '🔥 Getting intense...',
      '⚡ Almost there...',
      '🎆 HERE IT COMES...',
      '🌈 JACKPOT!!!',
    ];
  }

  for (const frame of endingFrames) {
    await interaction.editReply({ content: frame });
    await new Promise(resolve => setTimeout(resolve, tokens >= 10 ? 500 : 400));
  }

  return tokens;
}

export const data = new SlashCommandBuilder()
  .setName('submit')
  .setDescription('Submit your daily habit tracker picture for token rewards')
  .addAttachmentOption(option =>
    option
      .setName('image')
      .setDescription('Picture of your completed daily habits')
      .setRequired(true)
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await interaction.deferReply({ ephemeral: false });

    if (!interaction.guildId) {
      await interaction.editReply({
        content: '❌ This command can only be used in a server!',
      });
      return;
    }

    const userId = interaction.user.id;
    const guildId = interaction.guildId;
    const attachment = interaction.options.getAttachment('image', true);

    // Validate it's an image
    if (!attachment.contentType?.startsWith('image/')) {
      await interaction.editReply({
        content: '❌ Please upload a valid image file.',
      });
      return;
    }

    const db = getDb();

    // Check if user has habit settings configured
    const settings: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT * FROM habit_settings WHERE user_id = ? AND guild_id = ?',
        [userId, guildId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    const now = new Date();
    const timezone = await getUserTimeZone(userId, guildId);
    const { start: todayStart, end: todayEnd } = getDayBoundsInTimeZone(now, timezone);

    // Check if already submitted today (in the user's timezone)
    const existingSubmission: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT * FROM habit_submissions WHERE user_id = ? AND guild_id = ? AND submission_time >= ? AND submission_time < ?',
        [userId, guildId, todayStart.toISOString(), todayEnd.toISOString()],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    if (existingSubmission) {
      await interaction.editReply({
        content: '❌ You\'ve already submitted your habit tracker today!',
      });
      return;
    }

    // Determine if submission is early or late
    let isEarly = false;
    let isLate = false;
    let tokensEarned = 0;

    if (settings) {
      // The configured early/late times are interpreted in the user's timezone
      const currentTime = getMinutesOfDayInTimeZone(now, timezone);
      
      // 5-minute grace period for early submissions
      if (settings.early_time_minutes) {
        isEarly = currentTime <= settings.early_time_minutes + 5;
      }
      
      // 5-minute grace period before marking as late
      if (settings.late_time_minutes) {
        isLate = currentTime > settings.late_time_minutes + 5;
      }
    }

    // Only do gacha roll if submitted early
    if (isEarly) {
      tokensEarned = await animateGachaRoll(interaction);
    }

    // Save submission
    await new Promise<void>((resolve, reject) => {
      db.run(
        `INSERT INTO habit_submissions 
         (user_id, guild_id, submission_time, image_url, tokens_earned, is_late)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [userId, guildId, now.toISOString(), attachment.url, tokensEarned, isLate ? 1 : 0],
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });

    // Update user tokens if earned
    if (tokensEarned > 0) {
      await new Promise<void>((resolve, reject) => {
        db.run(
          `INSERT INTO user_tokens (user_id, guild_id, tokens)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id, guild_id) 
           DO UPDATE SET tokens = tokens + ?`,
          [userId, guildId, tokensEarned, tokensEarned],
          (err) => {
            if (err) reject(err);
            else resolve();
          }
        );
      });
    }

    // Get current token balance
    const tokenBalance: any = await new Promise((resolve, reject) => {
      db.get(
        'SELECT tokens FROM user_tokens WHERE user_id = ? AND guild_id = ?',
        [userId, guildId],
        (err, row) => {
          if (err) reject(err);
          else resolve(row);
        }
      );
    });

    // Create response embed
    const embed = new EmbedBuilder()
      .setColor(isLate ? 0xfee75c : 0x57f287)
      .setTitle(isLate ? '📸 Daily Habits Submitted (Late)' : '✅ Daily Habits Submitted')
      .setDescription(`<@${userId}> submitted their daily habit tracker!`)
      .setImage(attachment.url)
      .addFields(
        { name: '📅 Date', value: formatDateInTimeZone(now, timezone), inline: true },
        { name: '⏰ Time', value: formatTimeInTimeZone(now, timezone), inline: true },
        { name: '🌐 Timezone', value: timezone, inline: true }
      )
      .setTimestamp();

    if (isEarly && tokensEarned > 0) {
      embed.addFields({
        name: '🎉 Gacha Result',
        value: `You earned **${tokensEarned}** token${tokensEarned > 1 ? 's' : ''}!`,
        inline: false
      });
    } else if (isEarly && tokensEarned === 0) {
      embed.addFields({
        name: '😅 Gacha Result',
        value: 'No tokens this time... Better luck tomorrow!',
        inline: false
      });
    } else if (!isEarly && !isLate && settings) {
      embed.addFields({
        name: 'ℹ️ Gacha Status',
        value: 'Submitted on time, but past the early bonus window. No gacha roll available.',
        inline: false
      });
    }

    if (tokenBalance) {
      embed.addFields({
        name: '🪙 Token Balance',
        value: `${tokenBalance.tokens} token${tokenBalance.tokens !== 1 ? 's' : ''}`,
        inline: true
      });
    }

    await interaction.editReply({ embeds: [embed], content: '' });
    console.log(`📸 ${interaction.user.username} submitted habit tracker (${tokensEarned} tokens earned)`);

  } catch (error) {
    console.error('Error executing submit command:', error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: '❌ An error occurred while submitting your habit tracker.',
        ephemeral: true,
      });
    } else {
      await interaction.editReply({
        content: '❌ An error occurred while submitting your habit tracker.',
      });
    }
  }
}

