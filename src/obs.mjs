// OBS WebSocket v5 client (zero deps: built-in crypto + global WebSocket, Node 22+) + Auto Highlight Markers.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { clean } from './config.mjs';
import { webSocketProblem } from './compat.mjs';

const sha256b64 = (s) => crypto.createHash('sha256').update(s).digest('base64');
/** OBS v5 auth string: base64(sha256(base64(sha256(password + salt)) + challenge)) */
export const obsAuth = (password, salt, challenge) => sha256b64(sha256b64(password + salt) + challenge);

export class ObsClient {
  constructor({ url = 'ws://127.0.0.1:4455', password = '', WebSocketImpl = globalThis.WebSocket, timeoutMs = 4000 } = {}) {
    Object.assign(this, { url, password, WS: WebSocketImpl, timeoutMs }); this.ws = null; this.identified = false; this.pending = new Map(); this.n = 0; this.lastError = null;
  }
  connect() {
    const problem = webSocketProblem(this.WS, 'The OBS link'); if (problem) { this.lastError = problem; return Promise.reject(new Error(problem)); }
    return new Promise((resolve, reject) => {
      let done = false;
      const fail = (e) => { if (!done) { done = true; clearTimeout(t); this.lastError = e.message; try { this.ws?.close(); } catch {} reject(e); } };
      const t = setTimeout(() => fail(new Error('OBS connect timed out (is OBS open with WebSocket server enabled?)')), this.timeoutMs);
      let ws; try { ws = new this.WS(this.url); } catch (e) { return fail(new Error('That OBS address does not look right (' + this.url + '). It should look like ws://127.0.0.1:4455')); }
      this.ws = ws;
      ws.onerror = () => fail(new Error('Could not connect to OBS at ' + this.url));
      ws.onclose = () => { const was = this.identified; this.identified = false; if (was && this.ws === ws) { try { this.onDrop?.(); } catch { /* ignore */ } } for (const p of this.pending.values()) p.reject(new Error('OBS disconnected')); this.pending.clear(); fail(new Error('OBS closed the connection (wrong password?)')); };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
        if (m.op === 0) {
          const d = { rpcVersion: 1, eventSubscriptions: 0 };
          if (m.d.authentication) d.authentication = obsAuth(this.password, m.d.authentication.salt, m.d.authentication.challenge);
          ws.send(JSON.stringify({ op: 1, d }));
        } else if (m.op === 2) { this.identified = true; if (!done) { done = true; clearTimeout(t); resolve(this); } }
        else if (m.op === 7) {
          const p = this.pending.get(m.d.requestId); if (!p) return; this.pending.delete(m.d.requestId);
          m.d.requestStatus?.result ? p.resolve(m.d.responseData || {}) : p.reject(new Error(m.d.requestStatus?.comment || 'OBS request failed (code ' + m.d.requestStatus?.code + ')'));
        }
      };
    });
  }
  request(requestType, requestData = {}) {
    if (!this.identified) return Promise.reject(new Error('OBS not connected'));
    const requestId = 'r' + (++this.n);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(requestId); reject(new Error('OBS request timed out')); }, this.timeoutMs);
      this.pending.set(requestId, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      try { this.ws.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } })); } catch (e) { clearTimeout(t); this.pending.delete(requestId); reject(new Error('OBS is not answering (' + e.message + ')')); }
    });
  }
  close() { this.onDrop = null; this.identified = false; try { this.ws?.close(); } catch {} }
}

const tc = (sec, fps = 30) => { const s = Math.max(0, Math.floor(sec)); const f = Math.floor((sec - s) * fps); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, f].map((n) => String(n).padStart(2, '0')).join(':'); };
const hms = (sec) => tc(sec).slice(0, 8);

export class Highlights {
  constructor({ dataDir, obs = null, now = () => Date.now() }) { Object.assign(this, { dataDir, obs, now }); this.startedAt = now(); this.markers = []; }
  setObs(o) { this.obs = o; }
  async mark(label, { by = '' } = {}) {
    const lbl = clean(label, 60) || 'Highlight', who = clean(by, 24);
    let sec = (this.now() - this.startedAt) / 1000, source = 'session-clock', replay = false, obsNote = 'OBS not connected (demo): marker logged only';
    if (this.obs?.identified) {
      obsNote = 'OBS connected';
      try { const st = await this.obs.request('GetStreamStatus'); if (st.outputActive && st.outputDuration) { sec = st.outputDuration / 1000; source = 'obs-stream'; } else { const rs = await this.obs.request('GetRecordStatus'); if (rs.outputActive && rs.outputDuration) { sec = rs.outputDuration / 1000; source = 'obs-record'; } } } catch { /* fall back to session clock */ }
      try { await this.obs.request('SaveReplayBuffer'); replay = true; } catch (e) { obsNote = 'OBS connected; replay buffer not saved (' + e.message + ')'; }
    }
    const m = { n: this.markers.length + 1, iso: new Date(this.now()).toISOString(), seconds: Math.round(sec * 10) / 10, timecode: tc(sec), label: lbl, by: who, source, replaySaved: replay };
    this.markers.push(m);
    let writeError = null; try { this.#write(); } catch (e) { writeError = e.message; } // a full disk must never crash a stream
    return { ok: true, ...m, note: obsNote + (writeError ? ' (could not save the marker files: ' + writeError + ')' : '') };
  }
  #write() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    // Spreadsheet-safe: a cell that starts with = + - @ (or a tab/CR) gets a leading ' so Excel/Sheets never runs it as a formula.
    const q = (s) => { let v = String(s).replace(/[\r\n]+/g, ' '); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    const csv = 'n,iso_time,timecode,seconds,label,by,source,replay_saved\n' + this.markers.map((m) => [m.n, m.iso, m.timecode, m.seconds, q(m.label), q(m.by), m.source, m.replaySaved].join(',')).join('\n') + '\n';
    fs.writeFileSync(path.join(this.dataDir, 'highlights.csv'), csv);
    const edl = ['TITLE: Minecraft AI Highlights', 'FCM: NON-DROP FRAME', ''];
    for (const m of this.markers) { const a = tc(m.seconds), b2 = tc(m.seconds + 1); edl.push(String(m.n).padStart(3, '0') + '  AX       V     C        ' + a + ' ' + b2 + ' ' + a + ' ' + b2, '* FROM CLIP NAME: ' + m.label, '* LOC: ' + a + ' RED ' + m.label, ''); }
    fs.writeFileSync(path.join(this.dataDir, 'highlights.edl'), edl.join('\n'));
    const ch = ['00:00:00 Start', ...this.markers.map((m) => hms(m.seconds) + ' ' + m.label)];
    fs.writeFileSync(path.join(this.dataDir, 'highlights-chapters.txt'), ch.join('\n') + '\n');
  }
}
