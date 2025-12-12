import { Events, Client } from 'discord.js';

export const name = Events.ClientReady;
export const once = true;

export function execute(client: Client<true>): void {
  console.log(`✅ Ready! Logged in as ${client.user.tag}`);
  console.log(`📊 Serving ${client.guilds.cache.size} guild(s)`);
  console.log(`👥 Monitoring ${client.users.cache.size} user(s)`);
}
