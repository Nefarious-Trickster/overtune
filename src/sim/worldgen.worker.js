// Runs world generation off the main thread so the page stays responsive.
import { generateWorld } from './worldgen.js';

self.onmessage = (e) => {
  const { id, params } = e.data;
  try {
    const world = generateWorld(params, (fraction, label) => {
      self.postMessage({ id, type: 'progress', fraction, label });
    });
    self.postMessage({ id, type: 'done', world: world.toMessage() }, world.transferables());
  } catch (err) {
    self.postMessage({ id, type: 'error', message: String(err?.message ?? err) });
  }
};
