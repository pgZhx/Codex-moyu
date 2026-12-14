import { spawn } from 'node:child_process';
import { access, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, atomicJson, readJson } from './config.mjs';
import { windows } from './windows.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export class Cdp {
  sequence = 0;
  pending = new Map();
  onEvent = () => {};

  async connect(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'ws:' || parsed.hostname !== '127.0.0.1') throw new Error('调试接口必须位于本机回环地址');
    this.socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.socket.close(); reject(new Error('Edge 调试连接超时')); }, 4000);
      this.socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Edge 调试连接失败')); }, { once: true });
    });
    this.socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timeout);
        if (message.error) pending.reject(new Error(`CDP ${pending.method}: ${message.error.message}`));
        else pending.resolve(message.result);
      } else {
        Promise.resolve(this.onEvent(message)).catch(() => {});
      }
    });
    this.socket.addEventListener('close', () => {
      for (const pending of this.pending.values()) { clearTimeout(pending.timeout); pending.reject(new Error('Edge 已断开')); }
      this.pending.clear();
    });
  }

  send(method, params = {}, sessionId) {
    if (this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Edge 未连接'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} 超时`)); }, 5000);
      this.pending.set(id, { resolve, reject, timeout, method });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  close() { this.socket?.close(); }
}

function installMediaGuard() {
  if (globalThis.__codexMoyuMedia) return;
  let paused = true;
  const resumeMedia = new Set();
  const originalMute = new Map();
  const audioContexts = new Set();
  const resumeContexts = new Set();
  const stopMedia = media => {
    if (!media.paused) resumeMedia.add(media);
    if (!originalMute.has(media)) originalMute.set(media, media.muted);
    media.muted = true;
    media.pause();
  };
  document.addEventListener('play', event => {
    if (paused && event.target instanceof HTMLMediaElement) stopMedia(event.target);
  }, true);
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const Original = globalThis[name];
    if (!Original) continue;
    globalThis[name] = new Proxy(Original, {
      construct(Target, args) {
        const context = new Target(...args);
        audioContexts.add(context);
        const resume = context.resume.bind(context);
        context.resume = () => {
          if (paused) { resumeContexts.add(context); return Promise.resolve(); }
          return resume();
        };
        if (paused) { resumeContexts.add(context); context.suspend().catch(() => {}); }
        return context;
      },
    });
  }
  globalThis.__codexMoyuMedia = {
    async setPaused(value, playback = true) {
      paused = value;
      if (paused) {
        for (const media of document.querySelectorAll('video,audio')) stopMedia(media);
        for (const context of audioContexts) {
          if (context.state === 'running') { resumeContexts.add(context); await context.suspend().catch(() => {}); }
        }
      } else {
        for (const [media, muted] of originalMute) media.muted = muted;
        originalMute.clear();
        if (playback) {
          for (const context of resumeContexts) { if (context.state !== 'closed') await context.resume().catch(() => {}); }
          for (const media of resumeMedia) { if (media.isConnected) await media.play().catch(() => {}); }
        }
        resumeMedia.clear();
        resumeContexts.clear();
      }
      return { paused, mediaCount: document.querySelectorAll('video,audio').length, audioContexts: audioContexts.size };
    },
  };
}

const GUARD = `(${installMediaGuard.toString()})();`;

export async function findEdge(configured) {
  const candidates = configured ? [configured] : [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  for (const candidate of candidates) { try { await access(candidate); return candidate; } catch {} }
  throw new Error('未找到 Edge，请配置 browserPath');
}

export class Browser {
  sessions = new Map();
  targets = new Map();
  siteTargets = new Map();
  paused = true;
  warnings = [];

  constructor(config, dataDir = DATA_DIR) {
    this.config = config;
    this.dataDir = dataDir;
    this.profile = path.join(dataDir, 'edge-profile');
  }

  warn(error) {
    this.warnings.push(String(error.message).slice(0, 200));
    this.warnings = this.warnings.slice(-5);
  }

  async endpoint() {
    const lines = (await readFile(path.join(this.profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
    const port = Number(lines[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^\/devtools\/browser\/[a-zA-Z0-9-]+$/.test(lines[1])) throw new Error('Edge 调试端口文件无效');
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(700) });
    if (!response.ok) throw new Error('Edge 调试接口不可用');
    const info = await response.json();
    if (new URL(info.webSocketDebuggerUrl).pathname !== lines[1]) throw new Error('Edge 调试实例不匹配');
    this.port = port;
    return `ws://127.0.0.1:${port}${lines[1]}`;
  }

  async ensureConnected() {
    if (this.cdp?.socket.readyState === WebSocket.OPEN) return;
    await mkdir(this.profile, { recursive: true });
    let endpoint;
    try { endpoint = await this.endpoint(); } catch {}
    if (!endpoint) {
      const edge = await findEdge(this.config.browserPath);
      this.process = spawn(edge, [
        `--user-data-dir=${this.profile}`, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
        '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--no-startup-window',
      ], { windowsHide: true, detached: true, stdio: 'ignore' });
      let launchError;
      this.process.on('error', error => { launchError = error; });
      this.process.unref();
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        if (launchError) throw launchError;
        try { endpoint = await this.endpoint(); break; } catch { await delay(100); }
      }
      if (!endpoint) throw new Error('Edge 启动超时，请检查本机浏览器策略是否允许专用调试配置');
    }
    this.sessions.clear();
    this.targets.clear();
    this.cdp = new Cdp();
    await this.cdp.connect(endpoint);
    const binding = await windows('InspectPort', { port: this.port });
    if (!binding.ok) {
      await this.closeOwnedBrowser();
      throw new Error('Edge 调试接口未限制在本机，已关闭专用实例');
    }
    this.cdp.onEvent = event => this.handleEvent(event);
    await this.cdp.send('Target.setDiscoverTargets', { discover: true });
    const { targetInfos } = await this.cdp.send('Target.getTargets');
    await Promise.all(targetInfos.filter(target => target.type === 'page').map(target => this.attach(target.targetId)));
    const liveTargets = new Set(targetInfos.map(target => target.targetId));
    try {
      const saved = await readJson(path.join(this.dataDir, 'site-targets.json'));
      for (const [url, id] of Object.entries(saved)) { if (liveTargets.has(id)) this.siteTargets.set(url, id); }
    } catch (error) { if (error.code !== 'ENOENT') this.warn(new Error('无法恢复上次的专用窗口记录')); }
    for (const [url, id] of this.siteTargets) { if (!liveTargets.has(id)) this.siteTargets.delete(url); }
    await this.setPaused(true);
  }

  async handleEvent(message) {
    const { method, params, sessionId } = message;
    if (method === 'Target.targetCreated' && params.targetInfo.type === 'page') {
      await this.attach(params.targetInfo.targetId).catch(error => this.warn(error));
    } else if (method === 'Target.attachedToTarget' && ['page', 'iframe'].includes(params.targetInfo.type)) {
      await this.setupSession(params.sessionId, params.targetInfo.targetId, sessionId).catch(error => this.warn(error));
    } else if (method === 'Target.targetDestroyed') {
      const id = this.targets.get(params.targetId);
      this.sessions.delete(id);
      this.targets.delete(params.targetId);
      for (const [url, target] of this.siteTargets) { if (target === params.targetId) this.siteTargets.delete(url); }
    } else if (method === 'Runtime.executionContextCreated' && params.context.auxData?.isDefault) {
      const session = this.sessions.get(sessionId);
      if (!session) return;
      session.contexts.add(params.context.id);
      await this.applyContext(sessionId, params.context.id).catch(error => this.warn(error));
    } else if (method === 'Runtime.executionContextDestroyed') {
      this.sessions.get(sessionId)?.contexts.delete(params.executionContextId);
    } else if (method === 'Runtime.executionContextsCleared') {
      this.sessions.get(sessionId)?.contexts.clear();
    }
  }

  async attach(targetId) {
    const existing = this.targets.get(targetId);
    if (existing) return this.sessions.get(existing)?.ready;
    this.attaching ??= new Map();
    if (this.attaching.has(targetId)) return this.attaching.get(targetId);
    const promise = (async () => {
      const { sessionId } = await this.cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await this.setupSession(sessionId, targetId);
    })();
    this.attaching.set(targetId, promise);
    try { await promise; } finally { this.attaching.delete(targetId); }
  }

  async setupSession(sessionId, targetId, parentSessionId) {
    if (this.sessions.has(sessionId)) return this.sessions.get(sessionId).ready;
    const session = { targetId, parentSessionId, contexts: new Set() };
    this.sessions.set(sessionId, session);
    this.targets.set(targetId, sessionId);
    session.ready = (async () => {
      await this.cdp.send('Page.enable', {}, sessionId);
      await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: GUARD }, sessionId);
      await this.cdp.send('Runtime.enable', {}, sessionId);
      await this.cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
    })();
    return session.ready;
  }

  enabledTargets() {
    return new Set(this.config.sites.filter(site => site.enabled).map(site => this.siteTargets.get(site.url)).filter(Boolean));
  }

  sessionEnabled(sessionId) {
    const enabled = this.enabledTargets();
    let session = this.sessions.get(sessionId);
    for (let depth = 0; session && depth < 32; depth++) {
      if (enabled.has(session.targetId)) return true;
      session = this.sessions.get(session.parentSessionId);
    }
    return false;
  }

  async applyContext(sessionId, contextId) {
    const paused = this.paused || !this.sessionEnabled(sessionId);
    const expression = `${GUARD} globalThis.__codexMoyuMedia.setPaused(${JSON.stringify(paused)}, ${JSON.stringify(this.config.resumePlayback)});`;
    try {
      const result = await this.cdp.send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true, userGesture: !paused }, sessionId);
      if (result.exceptionDetails) throw new Error('页面媒体控制脚本执行失败');
      return result.result.value;
    } catch (error) {
      if (/Cannot find context|Execution context was destroyed|Session with given id not found|Target closed/.test(error.message)) return null;
      throw error;
    }
  }

  async setPaused(paused) {
    this.paused = paused;
    const results = await Promise.allSettled([...this.sessions].flatMap(([id, session]) => [...session.contexts].map(context => this.applyContext(id, context))));
    for (const result of results) { if (result.status === 'rejected') this.warn(result.reason); }
    return results.filter(result => result.status === 'fulfilled').map(result => result.value);
  }

  async prepareSites() {
    await this.ensureConnected();
    const { targetInfos } = await this.cdp.send('Target.getTargets');
    for (const site of this.config.sites.filter(site => site.enabled)) {
      if (this.siteTargets.has(site.url)) continue;
      const existing = targetInfos.find(target => target.type === 'page' && target.url === site.url);
      if (existing) { this.siteTargets.set(site.url, existing.targetId); continue; }
      const { targetId } = await this.cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true, background: true });
      this.siteTargets.set(site.url, targetId);
      await this.attach(targetId);
      const { windowId } = await this.cdp.send('Browser.getWindowForTarget', { targetId });
      await this.cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
      await this.cdp.send('Page.navigate', { url: site.url }, this.targets.get(targetId));
    }
    await atomicJson(path.join(this.dataDir, 'site-targets.json'), Object.fromEntries(this.siteTargets));
  }

  async windowIds(enabledOnly = false) {
    if (this.cdp?.socket.readyState !== WebSocket.OPEN) return [];
    const { targetInfos } = await this.cdp.send('Target.getTargets');
    const windows = new Set();
    const enabled = this.enabledTargets();
    for (const target of targetInfos.filter(target => target.type === 'page' && (!enabledOnly || enabled.has(target.targetId)))) {
      try { windows.add((await this.cdp.send('Browser.getWindowForTarget', { targetId: target.targetId })).windowId); } catch {}
    }
    return [...windows];
  }

  async ownedWindows() {
    if (this.cdp?.socket.readyState !== WebSocket.OPEN) return [];
    const { processInfo } = await this.cdp.send('SystemInfo.getProcessInfo');
    const pid = processInfo.find(process => process.type === 'browser')?.id;
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('无法验证专用 Edge 的进程身份');
    return (await windows('DiscoverEdge', { pid })).windows;
  }

  async show(stillWorking = () => true) {
    if (!stillWorking()) return;
    for (const windowId of await this.windowIds(true)) {
      if (!stillWorking()) return;
      await this.cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    }
    if (!stillWorking()) return;
    await this.setPaused(false);
    const targetId = [...this.enabledTargets()][0];
    if (targetId && stillWorking()) await this.cdp.send('Target.activateTarget', { targetId });
    const nativeWindows = await this.ownedWindows();
    const foreground = nativeWindows.find(window => window.isForeground) || nativeWindows.find(window => !window.isMinimized);
    if (foreground && stillWorking()) {
      const result = await windows('FocusEdge', foreground);
      if (!result.ok) this.warn(new Error('Windows 未授予 Edge 前台焦点'));
    }
  }

  async hide() {
    await this.setPaused(true);
    for (const window of await this.ownedWindows()) {
      const result = await windows('MinimizeEdge', window);
      if (!result.ok) throw new Error('Windows 未确认专用 Edge 窗口最小化');
    }
  }

  async closeOwnedBrowser() {
    if (this.cdp?.socket.readyState === WebSocket.OPEN) await this.cdp.send('Browser.close').catch(() => {});
    this.cdp?.close();
  }
}
