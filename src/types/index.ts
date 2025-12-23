export interface VoiceSession {
  id?: number;
  user_id: string;
  user_name: string;
  join_time: string;
  leave_time?: string;
  duration_minutes?: number;
  task_description?: string;
  completed: boolean;
  completion_type?: 'finished' | 'stopped' | 'break' | 'timeout';
  completion_image_url?: string;
  created_at?: string;
}

export interface Break {
  id?: number;
  user_id: string;
  user_name: string;
  focus_duration_minutes: number;
  break_duration_minutes: number;
  break_type: string;
  start_time: string;
  end_time?: string;
  returned_on_time: boolean;
  created_at?: string;
}

export interface Reminder {
  id?: number;
  user_id: string;
  reminder_type: string;
  scheduled_time: string;
  sent_time?: string;
  responded: boolean;
  created_at?: string;
}

export interface UserStats {
  user_id: string;
  total_focus_minutes: number;
  total_sessions: number;
  total_breaks: number;
  strikes: number;
  last_updated: string;
}

export interface UserStatsQuery {
  total_sessions: number;
  total_minutes: number;
  avg_session_minutes: number;
  completed_sessions: number;
}

export interface CalendarConfig {
  calendarId: string;
  userId: string;
}

export interface GuildConfig {
  voiceChannelId?: string;
  logChannelId?: string;
  googleCalendar?: {
    [key: string]: CalendarConfig;
  };
}

export interface Config {
  reminderDelayMinutes: number;
  adminUserId?: string;
  guilds: {
    [guildId: string]: GuildConfig;
  };
}
