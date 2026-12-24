// Engine levels. `random` is the chance of playing a random legal move instead
// of the engine's choice, which is what makes the lowest levels beatable.
export const LEVELS = [
  { name: 'Beginner', depth: 1, random: 0.45, desc: 'Blunders often. A gentle start.' },
  { name: 'Novice', depth: 1, random: 0.2, desc: 'Sees one move ahead, with frequent mistakes.' },
  { name: 'Casual', depth: 3, random: 0.08, desc: 'Spots simple tactics but still slips up.' },
  { name: 'Club', depth: 7, random: 0.02, desc: 'Punishes loose pieces.' },
  { name: 'Strong', depth: 9, desc: 'Sees most tactics. A real fight.' },
  { name: 'Expert', depth: 12, movetime: 2000, desc: 'Deep search, up to two seconds a move.' },
  { name: 'Master', movetime: 1000, desc: 'Full strength, one second a move.' },
  { name: 'Maximum', movetime: 3000, desc: 'Full strength, three seconds a move. Good luck.' },
];
