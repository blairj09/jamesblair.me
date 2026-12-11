/*
 * STAT 121 semesters, oldest first. A dated item (such as a spiritual thought)
 * belongs to the latest semester whose `start` is on or before its date.
 * To begin a new semester, add it to the end of this list and create
 * /stat-121/<slug>/ from the most recent semester's folder.
 */
const stat121Semesters = [
  { slug: 'fall-2026', name: 'Fall 2026', start: '2026-08-01' },
];

function stat121SemesterFor(date) {
  let match = stat121Semesters[0];
  for (const semester of stat121Semesters) {
    if (semester.start <= date) match = semester;
  }
  return match;
}
