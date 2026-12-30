import { loadConfig, saveConfig } from './config';

export type FeatureFlagName =
  | 'voiceReminderEnabled'
  | 'calendarJustificationsEnabled'
  | 'productivityReviewEnabled'
  | 'selfRegulationEnabled';

export type FeatureFlagState = Record<FeatureFlagName, boolean>;

export const FEATURE_FLAGS: Array<{
  name: FeatureFlagName;
  label: string;
  description: string;
  defaultValue: boolean;
}> = [
  {
    name: 'voiceReminderEnabled',
    label: 'Voice reminder',
    description: 'Ping users when a calendar task starts and they are not in the focus channel.',
    defaultValue: true,
  },
  {
    name: 'calendarJustificationsEnabled',
    label: 'Task change justifications',
    description: 'Ask users to justify same-day calendar task changes with /justify.',
    defaultValue: true,
  },
  {
    name: 'productivityReviewEnabled',
    label: 'Weekly productivity review',
    description: 'Send the weekly improved/unchanged/declined productivity report.',
    defaultValue: true,
  },
  {
    name: 'selfRegulationEnabled',
    label: 'STOP/START/CONTINUE',
    description: 'Weekly self-regulation plans, next-day pings, and review feedback.',
    defaultValue: true,
  },
];

export function getGuildFeatureFlags(guildId: string): FeatureFlagState {
  const guildConfig = loadConfig().guilds[guildId] || {};
  const state = {} as FeatureFlagState;
  for (const flag of FEATURE_FLAGS) {
    state[flag.name] = guildConfig[flag.name] ?? flag.defaultValue;
  }
  return state;
}

export function isFeatureEnabled(guildId: string, feature: FeatureFlagName): boolean {
  return getGuildFeatureFlags(guildId)[feature];
}

export function setFeatureEnabled(
  guildId: string,
  feature: FeatureFlagName,
  enabled: boolean
): FeatureFlagState {
  const config = loadConfig();
  if (!config.guilds[guildId]) config.guilds[guildId] = {};
  config.guilds[guildId][feature] = enabled;
  saveConfig(config);
  return getGuildFeatureFlags(guildId);
}
