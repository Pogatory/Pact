#!/usr/bin/env ts-node

/**
 * Google Calendar Setup Script
 * Run this once to authorize the bot to access Google Calendar
 */

import { getAuthUrl, getTokenFromCode } from '../services/googleAuth';
import readline from 'readline';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

async function setup() {
  console.log('🔐 Google Calendar Authorization Setup\n');
  console.log('This script will help you authorize the bot to access Google Calendar.\n');

  try {
    const authUrl = getAuthUrl();
    console.log('1️⃣  Visit this URL to authorize the application:\n');
    console.log(`   ${authUrl}\n`);
    console.log('2️⃣  After authorization, you\'ll receive a code. Paste it below:\n');

    rl.question('Enter the authorization code: ', async (code) => {
      try {
        await getTokenFromCode(code.trim());
        console.log('\n✅ Authorization successful!');
        console.log('📝 Token saved to token.json');
        console.log('\n🎉 You can now use Google Calendar features in your bot!');
        rl.close();
      } catch (error: any) {
        console.error('\n❌ Error saving token:', error.message);
        rl.close();
        process.exit(1);
      }
    });
  } catch (error: any) {
    console.error('❌ Error:', error.message);
    console.log('\nMake sure you have:');
    console.log('  1. Created a Google Cloud Project');
    console.log('  2. Enabled the Google Calendar API');
    console.log('  3. Created OAuth 2.0 credentials');
    console.log('  4. Downloaded credentials.json to the project root');
    rl.close();
    process.exit(1);
  }
}

setup();
