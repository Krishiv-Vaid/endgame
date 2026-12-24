// Checks that the WebAssembly engine loads and finds a mate in one, and
// something else when that move is excluded.
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '../static/engine/');
require(dir + 'endgame.js')({ wasmBinary: fs.readFileSync(dir + 'endgame.wasm'), print: () => {} }).then((M) => {
  M.ccall('eg_init', null, ['number'], [16]);
  const search = (exclude) => M.ccall('eg_search', 'string', ['string', 'string', 'number', 'number', 'string'],
    ['6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', '', 6, 0, exclude]);
  const best = search('');
  const second = search('a1a8');
  console.log('bestmove', best, 'second', second);
  if (best !== 'a1a8' || !second || second === 'a1a8') process.exit(1);
});
