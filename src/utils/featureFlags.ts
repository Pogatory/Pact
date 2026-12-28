import { loadConfig, saveConfig } from './config';

export type FeatureFlagName = 'calendarJustificationsEnabled' | 'voiceReminderEnabled';

export interface FeatureFlagState {
  calendarJustificationsEnabled: boolean;
  voiceReminderEnabled: boolean;
}

export function getGuildFeatureFlags(guildId: string): FeatureFlagState {
  const config = loadConfig();
  const guildConfig = config.guilds[guildId] || {};

  return {
    calendarJustificationsEnabled: guildConfig.calendarJustificationsEnabled ?? true,
    voiceReminderEnabled: guildConfig.voiceReminderEnabled ?? true,
  };
}

export function isFeatureEnabled(guildId: string, feature: FeatureFlagName): boolean {
  const flags = getGuildFeatureFlags(guildId);
  return feature === 'calendarJustificationsEnabled'
    ? flags.calendarJustificationsEnabled
    : flags.voiceReminderEnabled;
}

export function setFeatureEnabled(
  guildId: string,
  feature: FeatureFlagName,
  enabled: boolean
): FeatureFlagState {
  const config = loadConfig();
  if (!config.guilds[guildId]) {
    config.guilds[guildId] = {};
  }

  const guildConfig = config.guilds[guildId];
  if (feature === 'calendarJustificationsEnabled') {
    guildConfig.calendarJustificationsEnabled = enabled;
  } else {
    guildConfig.voiceReminderEnabled = enabled;
  }

  saveConfig(config);
  return getGuildFeatureFlags(guildId);
}
