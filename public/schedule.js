export const exampleStarts = [
  { courseId: '3d', date: '2027-01-07', capacity: 6, available: 3 },
  { courseId: '2d', date: '2027-01-12', capacity: 6, available: 2 },
  { courseId: 'unity', date: '2027-01-16', capacity: 6, available: 4 },
  { courseId: 'gamedev', date: '2027-01-21', capacity: 6, available: 1 },
  { courseId: 'ai', date: '2027-01-26', capacity: 6, available: 3 },
];

export function exampleStart(courseId, date) {
  return exampleStarts.find(item => item.courseId === courseId && item.date === date);
}

const dayFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const formatStart = date => dayFormat.format(new Date(date));
