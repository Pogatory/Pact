import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  ChannelType,
} from 'discord.js';
import fs from 'fs';
import path from 'path';
import { Config } from '../types';

export const data = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('Configure the Pact bot for this server')
  .addChannelOption(option =>
    option
      .setName('voice_channel')
      .setDescription('The voice channel to monitor for focus sessions')
      .addChannelTypes(ChannelType.GuildVoice)
      .setRequired(true)
  )
  .addChannelOption(option =>
    option
      .setName('log_channel')
      .setDescription('Text channel for session logs and tracking')
      .addChannelTypes(ChannelType.GuildText)
      .setRequired(true)
  )
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!interaction.guildId) {
      await interaction.reply({
        content: '❌ This command can only be used in a server!',
        ephemeral: true,
      });
      return;
    }

    const voiceChannel = interaction.options.getChannel('voice_channel', true);
    const logChannel = interaction.options.getChannel('log_channel', true);

    // Load or create config
    const configPath = path.join(__dirname, '..', '..', 'config.json');
    let config: Config;

    try {
      config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    } catch (error) {
      // Create new config if it doesn't exist
      config = {
        reminderDelayMinutes: 3,
        guilds: {},
      };
    }

    // Update guild config
    if (!config.guilds[interaction.guildId]) {
      config.guilds[interaction.guildId] = {};
    }
    config.guilds[interaction.guildId].voiceChannelId = voiceChannel.id;
    config.guilds[interaction.guildId].logChannelId = logChannel.id;

    // Save config
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

    await interaction.reply({
      content: `✅ Successfully configured!\n\n🎤 **Focus Channel:** ${voiceChannel}\n📋 **Log Channel:** ${logChannel}\n\nI'll now monitor the voice channel and log all focus sessions!`,
      ephemeral: false,
    });
  } catch (error) {
    console.error('Error executing setup command:', error);
    await interaction.reply({
      content: '❌ An error occurred while configuring the bot.',
      ephemeral: true,
    });
  }
}
