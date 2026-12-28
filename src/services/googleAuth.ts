import { google, calendar_v3 } from 'googleapis';
import fs from 'fs';
import path from 'path';
import { OAuth2Client } from 'google-auth-library';

const SCOPES = ['https://www.googleapis.com/auth/calendar.readonly'];
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const TOKEN_PATH = path.join(PROJECT_ROOT, 'token.json');
const CREDENTIALS_PATH = path.join(PROJECT_ROOT, 'credentials.json');

let oauth2Client: OAuth2Client | null = null;
let calendarClient: calendar_v3.Calendar | null = null;

/**
 * Load or create OAuth2 client for Google Calendar API
 */
export async function getAuthClient(): Promise<OAuth2Client> {
  if (oauth2Client) return oauth2Client;

  // Load client secrets
  if (!fs.existsSync(CREDENTIALS_PATH)) {
    throw new Error(
      '❌ credentials.json not found. Please download OAuth2 credentials from Google Cloud Console.'
    );
  }

  const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf-8'));
  const { client_secret, client_id, redirect_uris } = credentials.installed || credentials.web;

  oauth2Client = new google.auth.OAuth2(client_id, client_secret, redirect_uris[0]);

  // Check if we have a token
  if (fs.existsSync(TOKEN_PATH)) {
    const token = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf-8'));
    oauth2Client.setCredentials(token);
    // Persist refreshed tokens so the bot keeps working across restarts
    oauth2Client.on('tokens', (newTokens) => {
      try {
        const existing = fs.existsSync(TOKEN_PATH) ? JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf-8')) : {};
        fs.writeFileSync(TOKEN_PATH, JSON.stringify({ ...existing, ...newTokens }));
      } catch (error) {
        console.error('Failed to persist refreshed Google token:', error);
      }
    });
  } else {
    throw new Error(
      '❌ token.json not found. Run the authorization flow first to generate a token.'
    );
  }

  return oauth2Client;
}

/**
 * Generate authorization URL for OAuth flow
 */
export function getAuthUrl(): string {
  if (!fs.existsSync(CREDENTIALS_PATH)) {
    throw new Error('credentials.json not found');
  }

  const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf-8'));
  const { client_secret, client_id, redirect_uris } = credentials.installed || credentials.web;
  const tempClient = new google.auth.OAuth2(client_id, client_secret, redirect_uris[0]);

  return tempClient.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
  });
}

/**
 * Exchange authorization code for tokens
 */
export async function getTokenFromCode(code: string): Promise<void> {
  const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf-8'));
  const { client_secret, client_id, redirect_uris } = credentials.installed || credentials.web;
  const tempClient = new google.auth.OAuth2(client_id, client_secret, redirect_uris[0]);

  const { tokens } = await tempClient.getToken(code);
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens));
  oauth2Client = null;
  calendarClient = null;
  console.log('✅ Token stored to', TOKEN_PATH);
}

/**
 * Get cached calendar client
 */
export async function getCalendarClient(): Promise<calendar_v3.Calendar> {
  if (calendarClient) return calendarClient;
  const auth = await getAuthClient();
  calendarClient = google.calendar({ version: 'v3', auth });
  return calendarClient;
}
