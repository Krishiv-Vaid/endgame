// Engine levels, shared by the browser board and the browser extension.
// `random` is the chance of playing a random legal move instead of the engine's
// choice, which is what makes the lowest levels beatable.
export const LEVELS = [
  { name: 'Beginner', depth: 1, random: 0.45, desc: 'Barely looks ahead and blunders often. A gentle start.' },
  { name: 'Novice', depth: 1, random: 0.2, desc: 'Sees one move ahead, with frequent mistakes.' },
  { name: 'Casual', depth: 2, random: 0.08, desc: 'Spots simple tactics but still slips up.' },
  { name: 'Club', depth: 4, random: 0.02, desc: 'Solid club player. Punishes loose pieces.' },
  { name: 'Strong', depth: 6, desc: 'Calculates six plies deep. A real fight.' },
  { name: 'Expert', depth: 9, movetime: 2000, desc: 'Deep search, up to two seconds a move.' },
  { name: 'Master', movetime: 1000, desc: 'Full strength with one second per move.' },
  { name: 'Maximum', movetime: 3000, desc: 'Full strength with three seconds per move. Good luck.' },
];
