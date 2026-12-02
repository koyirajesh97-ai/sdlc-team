// Alert chime (Web Audio, no files) and desktop notifications.
let ctx = null;
export function unlockAudio() {
  try { if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); } catch { ctx = null; }
}
export function chime() {
  try {
    unlockAudio(); if (!ctx) return;
    const now = ctx.currentTime;
    [[880, 0], [1174.7, 0.16], [1568, 0.32]].forEach(([f, dt]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + dt);
      g.gain.exponentialRampToValueAtTime(0.18, now + dt + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dt + 0.5);
      o.connect(g).connect(ctx.destination); o.start(now + dt); o.stop(now + dt + 0.55);
    });
  } catch { /* audio not available */ }
}
export async function askNotifications() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'default') { try { return await Notification.requestPermission(); } catch { return 'denied'; } }
  return Notification.permission;
}
export function notify(title, body, tag) {
  try { if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, tag, renotify: true }); } catch { /* ignore */ }
}
const store = (() => { try { return window.localStorage; } catch { return null; } })();
export const prefs = {
  get(k, d) { try { const v = store && store.getItem(`sdlc-office:${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { store && store.setItem(`sdlc-office:${k}`, JSON.stringify(v)); } catch { /* storage unavailable */ } }
};
