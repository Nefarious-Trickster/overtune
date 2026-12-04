// Problems loading or drawing the world's art, told to the player as well as
// the console, so a missing piece is never silent.
const told = new Set();

export function reportProblem(what, err) {
  const reason = err?.message ?? String(err ?? '');
  console.warn(`${what}${reason ? `: ${reason}` : ''}`, err ?? '');
  const key = what + reason;
  if (told.has(key)) return;
  told.add(key);
  globalThis.dispatchEvent?.(new CustomEvent('genesis:problem', { detail: { what, reason } }));
}
