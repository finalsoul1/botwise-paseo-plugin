const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// Calendar arithmetic uses the daemon's local zone. Reject invalid and ambiguous wall times.
export function deadline(input: string, now = new Date()): string | null {
  const value = input.trim().replace(/[.!]$/, "");
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?Z$/.test(value)) {
    const instant = new Date(value);
    return Number.isFinite(+instant) && instant.toISOString().startsWith(value.slice(0,-1)) ? instant.toISOString() : null;
  }
  const parts = /^(.+?)(?: (?:at )?(\d{1,2})(?::(\d\d))?\s*(am|pm)?| (?:at )?(noon|midnight))?$/.exec(value.toLowerCase());
  if (!parts) return null;
  // A bare month and day ends in digits too. Preserve the day instead of reading it as an hour.
  if (/^[a-z]+ \d{1,2}$/i.test(value) && months.includes(parts[1])) { parts[1] = value.toLowerCase(); parts[2] = ""; }
  let [, date, h, m, half, word] = parts;
  let hour = h ? Number(h) : word === "noon" ? 12 : word === "midnight" ? 0 : 17;
  const minute = Number(m ?? 0);
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (half === "pm" ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return null;
  const day = new Date(now);
  day.setHours(12,0,0,0);
  const week = weekdays.indexOf(date.replace(/^(next|this) /, ""));
  const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date);
  const named = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(date);
  const relative = /^in (\d{1,3}) (days?|weeks?)$/.exec(date);
  if (week >= 0) {
    let delta = (week - now.getDay() + 7) % 7;
    if (date.startsWith("next ")) delta = 7 - (now.getDay()+6)%7 + (week+6)%7;
    else if (!delta && now.getHours()*60+now.getMinutes() >= hour*60+minute && !date.startsWith("this ")) delta = 7;
    day.setDate(day.getDate()+delta);
  } else if (date === "tomorrow") day.setDate(day.getDate()+1);
  else if (relative) day.setDate(day.getDate()+Number(relative[1])*(relative[2].startsWith("week") ? 7 : 1));
  else if (iso || named) {
    const month = iso ? Number(iso[2])-1 : months.indexOf(named![1]);
    const n = Number(iso?.[3] ?? named?.[2]);
    const year = Number(iso?.[1] ?? named?.[3] ?? now.getFullYear());
    day.setFullYear(year,month,n);
    if (day.getMonth() !== month || day.getDate() !== n) return null;
    if (named && !named[3] && day.toDateString() !== now.toDateString() && day < now) day.setFullYear(year+1);
  } else if (date !== "today") return null;
  day.setHours(hour,minute,0,0);
  if (day.getHours() !== hour || day.getMinutes() !== minute) return null;
  const later = new Date(+day+3600000);
  if (later.getHours() === hour && later.getMinutes() === minute) return null;
  return day.toISOString();
}
