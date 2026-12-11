// Shows the current semester (the latest one in semesters.js that has started) in the hub heading.
(function () {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(new Date());
  document.getElementById('current-semester').textContent = stat121SemesterFor(today).name + '.';
})();
