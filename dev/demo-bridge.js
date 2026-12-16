// Replaces the native message handler only in the offline sample. Standalone
// previews never create files, start applications or open the example sites.
const native = (() => {
  const settings = {
    openDelaySeconds: 5, maxBreakMinutes: 0, siteMode: 'all', focusMode: 'smart',
    motionEnabled: true, resumePlayback: true,
    sites: [
      { name: '抖音', url: 'https://www.douyin.com/', enabled: true },
      { name: '哔哩哔哩', url: 'https://www.bilibili.com/', enabled: true },
      { name: '小红书', url: 'https://www.xiaohongshu.com/', enabled: false },
    ],
  };
  let enabled = true, snoozeUntil = 0, revision = 1;
  const app = total => ({ complete: true, recorded: true, registered: total, total, mode: 'live' });
  const status = () => ({
    enabled, installed: true, running: false, appVersion: '__VERSION__', mode: 'live', phase: 'idle',
    notice: '已开启', today: { seconds: 495, count: 3 }, apps: { codex: app(5), antigravity: app(3) },
    siteCount: settings.sites.filter(site => site.enabled).length, snoozeUntil,
    openDelaySeconds: settings.openDelaySeconds, maxBreakMinutes: settings.maxBreakMinutes,
    focusMode: settings.focusMode, motionEnabled: settings.motionEnabled,
  });
  const draft = () => ({ settings, revision: String(revision) });
  const started = Date.now();
  const events = [
    { kind: 'break_end', at: started - 11000, provider: 'codex', durationSeconds: 90 },
    { kind: 'break_start', at: started - 101000, provider: 'codex' },
    { kind: 'hook', event: 'UserPromptSubmit', at: started - 106000, provider: 'codex' },
    { kind: 'break_end', at: started - 340000, provider: 'antigravity', durationSeconds: 180 },
    { kind: 'break_start', at: started - 520000, provider: 'antigravity' },
  ];
  function respond({ action, data }) {
    switch (action) {
      case 'status': return status();
      case 'appearance': return { appearance: data?.appearance || 'light' };
      case 'activity': return { events };
      case 'settings': return draft();
      case 'save':
        Object.assign(settings, data.settings);
        revision++;
        return { ...draft(), status: status() };
      case 'enable':
        enabled = true;
        return status();
      case 'disable':
        enabled = false;
        snoozeUntil = 0;
        return status();
      case 'snooze':
        snoozeUntil = data.minutes ? Date.now() + data.minutes * 60000 : 0;
        return status();
      default: return { error: '离线试用不会检测或更改电脑上的应用。' };
    }
  }
  return {
    postMessage(line) {
      const request = JSON.parse(line);
      if (request.panelState) return;
      const bytes = new TextEncoder().encode(JSON.stringify(respond(request)));
      let raw = '';
      for (const byte of bytes) raw += String.fromCharCode(byte);
      queueMicrotask(() => window.moyuReceive(btoa(raw)));
    },
  };
})();

// Only the appearance choice is shared with a preview frame.
window.addEventListener('message', event => {
  if (event.source !== window.parent || !['moyu:dark', 'moyu:light'].includes(event.data)) return;
  const mode = event.data.slice(5);
  if (document.documentElement.classList.contains('dark') !== (mode === 'dark')) showAppearance(mode);
});
