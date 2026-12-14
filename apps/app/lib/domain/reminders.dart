/// Reminder days a new shop starts with, counted from the due date (FR-4.1): 1 day before, the day, 3 and 7 after.
const defaultReminderDays = [-1, 0, 3, 7];

/// FR-4.3: reminders go out from 9 am until 8 pm in India, whatever this device's time zone. The API checks too.
bool isReminderTime(DateTime now) {
  final hour = now.toUtc().add(const Duration(hours: 5, minutes: 30)).hour;
  return hour >= 9 && hour < 20;
}
