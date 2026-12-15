// Runs searches off the main thread. Messages in: { id, type: 'solve'|'generate'|'hint', ... }.
// Messages out: { id, type: 'progress', expanded, frontier } while a search runs, then
// { id, type: 'done', result } or { id, type: 'error', message }.

import { SOLVERS, hint } from './solvers.js';
import { generate } from './generator.js';

self.onmessage = (event) => {
  const { id, type } = event.data;
  try {
    let result;
    if (type === 'solve') {
      const { algorithm, board, budget, depthLimit } = event.data;
      const solver = SOLVERS[algorithm];
      if (!solver) throw new Error('Unknown algorithm ' + algorithm);
      result = solver(board, {
        budget,
        depthLimit,
        onProgress: (expanded, frontier) => self.postMessage({ id, type: 'progress', expanded, frontier }),
      });
    } else if (type === 'generate') {
      result = generate(event.data.options);
    } else if (type === 'hint') {
      result = hint(event.data.board, { avoid: event.data.avoid });
    } else {
      throw new Error('Unknown request ' + type);
    }
    self.postMessage({ id, type: 'done', result });
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err.message });
  }
};
