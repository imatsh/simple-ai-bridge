// Your config.json, updated safely (pure Node built-ins).
// What this file does: changes a few named settings in config.json (onboardingComplete, streamDeckToken, the
// Minecraft connection you save on the Connect screen, the undo parking spot). It merges them into the file
// that is already there, so your API keys, Discord token and RCON password are never wiped. It writes a temp file
// and renames it, so a crash can't leave a half-written config.
// What it never does: no network calls, no telemetry, no npm packages. config.json is git-ignored.
import fs from 'node:fs';
import path from 'node:path';
import { deepMerge } from './config.mjs';

export class ConfigFile {
  /** file = the config.json to keep in sync, or null for "memory only" (used by tests and inline configs). */
  constructor({ file = null, seedFile = null, config } = {}) { Object.assign(this, { file, seedFile, config }); }
  get persistent() { return !!this.file; }
  /**
   * The settings object saved on disk (or {}). v0.8.3: a 0-byte / blank file is read as {} with a plain warning (it
   * used to stop the server starting). A file holding valid JSON that is not a settings object ([], null, "hello",
   * 42) is copied to config.json.bak first, so nothing you typed is lost, and then treated as {}. A file that is not
   * valid JSON at all is never overwritten: you get an error and nothing changes.
   */
  read() {
    this.warning = null;
    for (const f of [this.file, this.seedFile]) {
      if (!f || !fs.existsSync(f)) continue;
      const raw = fs.readFileSync(f, 'utf8'), text = raw.replace(/^\uFEFF/, '');
      if (!text.trim()) { this.warning = path.basename(f) + ' is empty, so it was treated as {} (no settings yet).'; return {}; }
      let data;
      try { data = JSON.parse(text); } catch { throw new Error('config.json is not valid JSON, so nothing was changed. Fix it or run node setup.mjs.'); }
      if (data && typeof data === 'object' && !Array.isArray(data)) return data;
      if (f === this.file) { // v0.8.4 (N2): always back up with strict 0600 permissions
        try { fs.writeFileSync(f + '.bak', raw, { mode: 0o600 }); try { fs.chmodSync(f + '.bak', 0o600); } catch {} this.backedUp = f + '.bak'; } catch { /* still safe: we just start from {} */ }
      }
      this.warning = path.basename(f) + ' held ' + (data === null ? 'null' : Array.isArray(data) ? 'a list ([])' : 'a ' + typeof data) + ' instead of settings, so it was treated as {}' + (this.backedUp ? ' (the old file was kept as ' + path.basename(this.backedUp) + ')' : '') + '.';
      return {};
    }
    return {};
  }
  /** Merge "patch" into the running config and (if file-backed) into config.json. Only the given keys change. */
  update(patch) {
    if (!patch || typeof patch !== 'object') return this.config;
    // Work on a copy: the caller's object is never shared, and if the file can't be written the running config is left as it was.
    const p = structuredClone(patch);
    if (this.file) {
      const next = deepMerge(this.read(), p);
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    }
    Object.assign(this.config, deepMerge(this.config, structuredClone(p)));
    return this.config;
  }
}
