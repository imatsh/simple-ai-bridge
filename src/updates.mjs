// A manual update check. Nothing here runs until a parent presses the button.
// What this file does: asks GitHub for the latest release, once, after that click.
// What it never does: no background checks, no telemetry, no npm packages.
const RELEASE_URL = 'https://api.github.com/repos/imatsh/simple-ai-bridge/releases/latest';

export function parseSemver(value) {
  const parts = String(value || '').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10));
  return [0, 1, 2].map((i) => (Number.isFinite(parts[i]) ? parts[i] : 0));
}

export function compareSemver(a, b) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (left[i] > right[i]) return 1;
    if (left[i] < right[i]) return -1;
  }
  return 0;
}

export function updateSteps(current, latest) {
  if (compareSemver(current, latest) >= 0) {
    return ["You're up to date. You are on " + current + '.'];
  }
  return [
    'You are on ' + current + '. The latest release is ' + latest + '.',
    'Download the zip from the release page, unzip it beside this copy, and start it with 01 - DOUBLE CLICK TO START.bat or the Mac launcher.',
    'Your settings stay in the data folder. Nothing updates by itself.',
  ];
}

export async function checkForUpdates({ fetchImpl, current = '1.0.0', timeoutMs = 4000 } = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false, offline: true, current, message: 'Update check is not available right now.' };
  try {
    const res = await fetchImpl(RELEASE_URL, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'simple-ai-bridge' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res || !res.ok) return { ok: false, offline: true, current, message: 'Could not reach the update page. You can try again later.' };
    const data = await res.json();
    const latest = String(data.tag_name || '').replace(/^v/, '') || current;
    const upToDate = compareSemver(current, latest) >= 0;
    const steps = updateSteps(current, latest);
    return {
      ok: true,
      current,
      latest,
      same: latest === current,
      upToDate,
      steps,
      summary: steps.join(' '),
      message: steps[0],
    };
  } catch {
    return { ok: false, offline: true, current, message: 'You appear to be offline. Nothing was changed.' };
  }
}
