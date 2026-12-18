// Multi-step undo and one-click save for a build.
// What this file does: remembers each placed step, undoes the newest one, and saves the rest as a data-only skill.
// What it never does: no network calls, no telemetry, no npm packages, no player names.
let seq = 1;
export function createBuildLog() {
  const stack = [];
  return {
    push(step) {
      const row = { id: seq++, label: String(step.label || 'place').slice(0, 40), block: step.block || 'oak_planks', at: step.at || { x: 0, y: 0, z: 0 } };
      stack.push(row);
      return row;
    },
    undo() {
      const row = stack.pop();
      return row ? { ok: true, removed: row, left: stack.length } : { ok: false, error: 'Nothing to undo.', left: 0 };
    },
    save(title = 'Saved build') {
      return {
        format: 'simple-ai-bridge-skill', id: 'saved-build', title: String(title).slice(0, 60), kind: 'build', games: ['minecraft', 'roblox'],
        steps: stack.map((s) => ({ action: 'place', x: s.at.x, y: s.at.y, z: s.at.z, block: s.block })),
      };
    },
    size() { return stack.length; },
  };
}
