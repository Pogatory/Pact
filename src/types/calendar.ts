export interface CalendarEvent {
  id: string;
  summary: string;
  description?: string;
  start: Date;
  end: Date;
  userId: string;
}

export interface ReminderSchedule {
  eventId: string;
  userId: string;
  scheduledTime: Date;
  reminded: boolean;
}
