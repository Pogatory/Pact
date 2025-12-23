import { REST, Routes } from 'discord.js';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

const commands: any[] = [];
const commandsPath = path.join(__dirname, 'commands');

// Support both .ts (when running with ts-node) and .js (when running compiled)
const commandFiles = fs.readdirSync(commandsPath).filter(file => 
  (file.endsWith('.ts') || file.endsWith('.js')) && !file.endsWith('.d.ts')
);

for (const file of commandFiles) {
  const filePath = path.join(commandsPath, file);
  const command = require(filePath);
  if ('data' in command && 'execute' in command) {
    commands.push(command.data.toJSON());
  }
}

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const guildId = process.env.DISCORD_GUILD_ID; // Optional: for faster dev deployment

if (!token || !clientId) {
  console.error('❌ Missing DISCORD_TOKEN or DISCORD_CLIENT_ID in environment variables');
  process.exit(1);
}

const rest = new REST().setToken(token);

(async () => {
  try {
    console.log(`🔄 Started refreshing ${commands.length} application (/) commands.`);

    if (guildId) {
      // Deploy to specific guild (instant, great for development)
      const data = await rest.put(
        Routes.applicationGuildCommands(clientId, guildId),
        { body: commands }
      ) as any[];

      console.log(`✅ Successfully reloaded ${data.length} guild-specific application (/) commands.`);
      console.log(`ℹ️  Commands are instantly available in guild: ${guildId}`);
    } else {
      // Deploy globally (available to all servers the bot joins)
      const data = await rest.put(
        Routes.applicationCommands(clientId),
        { body: commands }
      ) as any[];

      console.log(`✅ Successfully reloaded ${data.length} global application (/) commands.`);
      console.log('ℹ️  Note: Global commands may take up to 1 hour to propagate to all servers.');
      console.log('💡 Tip: Set DISCORD_GUILD_ID in .env for instant deployment during development.');
    }
  } catch (error) {
    console.error('❌ Error deploying commands:', error);
  }
})();
