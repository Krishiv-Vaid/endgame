// Checks the move labels on hand-made evaluations.
//   extension/build.sh && node extension/tests/classify.mjs
import assert from 'node:assert/strict';
import { fromPgn } from '../dist/endgame-extension/games.js';
import { classify, winChance, toCp } from '../dist/endgame-extension/classify.js';

assert.equal(toCp({ type: 'mate', value: 3 }), 99997);
assert.equal(winChance(0), 0.5);
assert.ok(winChance(300) > 0.7 && winChance(300) < 0.8);

// 1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#
const { game } = fromPgn('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0');
const cls = (evals, probes, i) => classify(game, evals, probes, i).cls;
// evals[i].cp is from the side to move's view.
const E = (cp, best, pv = []) => ({ cp, best, pv });

// Best: the engine's move.
assert.equal(cls([E(30, 'e2e4'), E(-30, 'e7e5')], [], 0), 'best');
// Excellent / good / inaccuracy / mistake / blunder by lost winning chance.
assert.equal(cls([E(30, 'd2d4'), E(-25, 'e7e5')], [], 0), 'excellent');
assert.equal(cls([E(30, 'd2d4'), E(10, 'e7e5')], [], 0), 'good');
assert.equal(cls([E(30, 'd2d4'), E(50, 'e7e5')], [], 0), 'inaccuracy');
assert.equal(cls([E(30, 'd2d4'), E(150, 'e7e5')], [], 0), 'mistake');
assert.equal(cls([E(30, 'd2d4'), E(600, 'e7e5')], [], 0), 'blunder');
// Great: best move, and the second-best move loses a lot.
assert.equal(cls([E(30, 'e2e4'), E(-30, 'e7e5')], [-300], 0), 'great');
// Miss: black errs (White goes from +0.3 to +4), White then gives it back.
assert.equal(cls([E(30, 'e2e4'), E(-30, 'e7e5'), E(400, 'g1f3'), E(-30, 'x')], [], 2), 'miss');
// ... but if White ends up worse than before the gift, it's a blunder.
assert.equal(cls([E(30, 'e2e4'), E(-30, 'e7e5'), E(400, 'g1f3'), E(300, 'x')], [], 2), 'blunder');
// Brilliant: 3. Nxe5 gives a knight for a pawn in the engine's line, and the
// position stays good for White.
const sac = fromPgn('1. e4 e5 2. Nf3 d6 3. Nxe5 dxe5 1-0').game;
const evs = [E(30, 'e2e4'), E(-30, 'e7e5'), E(30, 'g1f3'), E(-30, 'd7d6'), E(80, 'f3e5'), E(-80, 'd6e5', ['d6e5', 'd1h5'])];
assert.equal(classify(sac, evs, [], 4).cls, 'brilliant');
// Checkmate last move: evals at the mated position is -MATE.
assert.equal(cls([...Array(6).fill(E(0, 'x')), E(99990, 'h5f7'), E(-100000, '')], [], 6), 'best');
console.log('extension classify: ok');
