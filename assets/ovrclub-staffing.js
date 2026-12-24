(function () {
  const capacity = 60;
  const limits = Object.freeze([6, 11, 16, 21, 26, 30, 35, 40, 45, 50, 55, 60]);
  function forCourses(value) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= capacity ? limits.findIndex(x => n <= x) + 2 : null;
  }
  window.OVRClubStaffing = Object.freeze({ capacity, forCourses });
})();
