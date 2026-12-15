import { spawn } from 'node:child_process';
import { access, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DATA_DIR, atomicJson, readJson } from './config.mjs';
import { windows } from './windows.mjs';
import { macBrowserPath } from './macos.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const siteKey = url => createHash('sha256').update(url).digest('hex');

export class Cdp {
  sequence = 0;
  pending = new Map();
  onEvent = () => {};

  async connect(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'ws:' || parsed.hostname !== '127.0.0.1') throw new Error('调试接口必须位于本机回环地址');
    this.socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.socket.close(); reject(new Error('浏览器调试连接超时')); }, 4000);
      this.socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('浏览器调试连接失败')); }, { once: true });
    });
    this.socket.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timeout);
        if (message.error) pending.reject(new Error(`CDP ${pending.method}: ${message.error.message}`));
        else pending.resolve(message.result);
      } else {
        Promise.resolve().then(() => this.onEvent(message)).catch(() => {});
      }
    });
    this.socket.addEventListener('close', () => {
      for (const pending of this.pending.values()) { clearTimeout(pending.timeout); pending.reject(new Error('浏览器已断开')); }
      this.pending.clear();
    });
  }

  send(method, params = {}, sessionId) {
    if (this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('浏览器未连接'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} 超时`)); }, 5000);
      this.pending.set(id, { resolve, reject, timeout, method });
      try { this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
      catch (error) { clearTimeout(timeout); this.pending.delete(id); reject(error); }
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
        context.addEventListener('statechange', () => {
          if (context.state === 'closed') { audioContexts.delete(context); resumeContexts.delete(context); }
          else if (paused && context.state === 'running') {
            resumeContexts.add(context);
            context.suspend().catch(() => {});
          }
        });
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
    setPaused(value, playback = true) {
      paused = value;
      if (paused) {
        for (const media of originalMute.keys()) {
          if (!media.isConnected) { originalMute.delete(media); resumeMedia.delete(media); }
        }
        for (const media of document.querySelectorAll('video,audio')) stopMedia(media);
        for (const context of audioContexts) {
          if (context.state === 'running') { resumeContexts.add(context); context.suspend().catch(() => {}); }
        }
      } else {
        for (const [media, muted] of originalMute) media.muted = muted;
        originalMute.clear();
        if (playback) {
          // A blocked play() promise must never hold up a later pause or focus change.
          for (const context of resumeContexts) { if (context.state !== 'closed') context.resume().catch(() => {}); }
          for (const media of resumeMedia) { if (media.isConnected) media.play().catch(() => {}); }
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
  if (process.platform === 'darwin') {
    const browser = macBrowserPath(configured);
    if (browser) return browser.binary;
    throw new Error('请安装 Microsoft Edge 或 Google Chrome 到 Applications，或配置 browserPath');
  }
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
    const profile = process.platform === 'darwin' ? macBrowserPath(config.browserPath)?.profile : null;
    this.profile = path.join(dataDir, profile || 'edge-profile');
  }

  get connected() { return this.cdp?.socket?.readyState === WebSocket.OPEN; }

  warn(error) {
    this.warnings.push(String(error.message).slice(0, 200));
    this.warnings = this.warnings.slice(-5);
  }

  async endpoint() {
    const lines = (await readFile(path.join(this.profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
    const port = Number(lines[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^\/devtools\/browser\/[a-zA-Z0-9-]+$/.test(lines[1])) throw new Error('浏览器调试端口文件无效');
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(700), redirect: 'error' });
    if (!response.ok) throw new Error('浏览器调试接口不可用');
    const info = await response.json();
    if (new URL(info.webSocketDebuggerUrl).pathname !== lines[1]) throw new Error('浏览器调试实例不匹配');
    this.port = port;
    return `ws://127.0.0.1:${port}${lines[1]}`;
  }

  async ensureConnected() {
    if (this.connected && this.initialized) return;
    this.initialized = false;
    this.cdp?.close();
    this.port = null;
    this.paused = true;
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
      if (!endpoint) throw new Error('浏览器启动超时，请检查本机浏览器策略是否允许专用调试配置');
    }
    this.sessions.clear();
    this.targets.clear();
    this.attaching = new Map();
    this.cdp = new Cdp();
    await this.cdp.connect(endpoint);
    const binding = await windows('InspectPort', { port: this.port });
    if (!binding.ok) {
      await this.closeOwnedBrowser();
      throw new Error('浏览器调试接口未限制在本机，已关闭专用实例');
    }
    const connection = this.cdp;
    connection.onEvent = event => { if (connection === this.cdp) return this.handleEvent(event); };
    await this.cdp.send('Target.setDiscoverTargets', { discover: true });
    const { targetInfos } = await this.cdp.send('Target.getTargets');
    await Promise.all(targetInfos.filter(target => target.type === 'page').map(target => this.attach(target.targetId)));
    const liveTargets = new Set(targetInfos.map(target => target.targetId));
    try {
      const saved = await readJson(path.join(this.dataDir, 'site-targets.json'));
      // Read legacy URL keys once. Future records contain only digests and target IDs.
      for (const [key, id] of Object.entries(saved)) {
        if (!liveTargets.has(id)) continue;
        const digest = /^[a-f0-9]{64}$/.test(key) ? key : siteKey(key);
        this.savedTargets.set(digest, id);
      }
    } catch (error) { if (error.code !== 'ENOENT') this.warn(new Error('无法恢复上次的专用窗口记录')); }
    for (const [url, id] of this.siteTargets) { if (!liveTargets.has(id)) this.siteTargets.delete(url); }
    await this.setPaused(true);
    this.initialized = true;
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
      for (const [key, target] of this.savedTargets) { if (target === params.targetId) this.savedTargets.delete(key); }
    } else if (method === 'Target.detachedFromTarget') {
      const detached = this.sessions.get(params.sessionId);
      if (detached && this.targets.get(detached.targetId) === params.sessionId) this.targets.delete(detached.targetId);
      this.sessions.delete(params.sessionId);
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
    if (!this.connected) return [];
    const results = await Promise.allSettled([...this.sessions].flatMap(([id, session]) => [...session.contexts].map(context => this.applyContext(id, context))));
    for (const result of results) { if (result.status === 'rejected') this.warn(result.reason); }
    return results.filter(result => result.status === 'fulfilled').map(result => result.value);
  }

  savedTargets = new Map();

  async prepareSites(current = () => true, showingImmediately = false) {
    if (!current() || !this.config.sites.some(site => site.enabled)) return;
    await this.ensureConnected();
    if (!current()) return;
    const { targetInfos } = await this.cdp.send('Target.getTargets');
    const live = new Set(targetInfos.filter(target => target.type === 'page').map(target => target.targetId));
    for (const [url, id] of this.siteTargets) { if (!live.has(id)) this.siteTargets.delete(url); }
    for (const [key, id] of this.savedTargets) { if (!live.has(id)) this.savedTargets.delete(key); }
    for (const site of this.config.sites.filter(site => site.enabled)) {
      if (!current()) return;
      if (this.siteTargets.has(site.url)) continue;
      const key = siteKey(site.url);
      const existing = this.savedTargets.get(key) || targetInfos.find(target => target.type === 'page' && target.url === site.url)?.targetId;
      let created;
      try {
        const targetId = existing || (created = (await this.cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true, background: true })).targetId);
        await this.attach(targetId);
        if (created) {
          if (!showingImmediately) {
            const { windowId } = await this.cdp.send('Browser.getWindowForTarget', { targetId });
            await this.cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
          }
          if (!current()) { await this.cdp.send('Target.closeTarget', { targetId }); return; }
          // Navigation can block on slow networks. Never wait for a page load in the
          // hook path, and never let one slow site delay the other windows.
          void this.cdp.send('Page.navigate', { url: site.url }, this.targets.get(targetId))
            .then(result => { if (result.errorText) this.warn(new Error('有网站未能加载，请检查网址或网络')); })
            .catch(() => this.warn(new Error('有网站仍在加载，请检查网络')));
        }
        this.siteTargets.set(site.url, targetId);
        this.savedTargets.set(key, targetId);
      } catch {
        if (created) await this.cdp.send('Target.closeTarget', { targetId: created }).catch(() => {});
        this.warn(new Error('有网站未能创建专用窗口'));
      }
    }
    if (current() && !this.enabledTargets().size) throw new Error('没有可用的网站窗口');
    await atomicJson(path.join(this.dataDir, 'site-targets.json'), Object.fromEntries(this.savedTargets));
  }

  async windowIds(enabledOnly = false) {
    if (!this.connected) return [];
    const { targetInfos } = await this.cdp.send('Target.getTargets');
    const windows = new Set();
    const enabled = this.enabledTargets();
    for (const target of targetInfos.filter(target => target.type === 'page' && (!enabledOnly || enabled.has(target.targetId)))) {
      try { windows.add((await this.cdp.send('Browser.getWindowForTarget', { targetId: target.targetId })).windowId); } catch {}
    }
    return [...windows];
  }

  async browserPid() {
    const { processInfo } = await this.cdp.send('SystemInfo.getProcessInfo');
    const pid = processInfo.find(process => process.type === 'browser')?.id;
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('无法验证专用浏览器的进程身份');
    return pid;
  }

  async ownedWindows() {
    if (!this.connected) return [];
    return (await windows('DiscoverEdge', { pid: await this.browserPid() })).windows;
  }

  async ownsForeground() {
    return this.connected && (await windows('DiscoverEdge', { pid: await this.browserPid() })).foregroundOwned;
  }

  async show(stillWorking = () => true) {
    if (!stillWorking()) return;
    const ids = await this.windowIds(true);
    if (!ids.length && stillWorking()) throw new Error('找不到已启用的网站窗口');
    for (const windowId of ids) {
      if (!stillWorking()) return;
      await this.cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    }
    if (!stillWorking()) return;
    await this.setPaused(false);
    const targetId = [...this.enabledTargets()][0];
    if (targetId && stillWorking()) await this.cdp.send('Target.activateTarget', { targetId });
    if (!stillWorking()) return;
    const nativeWindows = await this.ownedWindows();
    const foreground = nativeWindows.find(window => window.isForeground) || nativeWindows.find(window => !window.isMinimized)
      || (process.platform === 'darwin' ? nativeWindows[0] : null);
    if (foreground && !foreground.isForeground && stillWorking()) {
      const result = await windows('FocusEdge', foreground);
      if (!result.ok) this.warn(new Error('系统未授予专用浏览器前台焦点'));
    }
  }

  async hide() {
    if (!this.connected) return { wasForeground: false, count: 0 };
    const [result] = await Promise.all([
      this.browserPid().then(pid => windows('HideEdge', { pid })),
      this.setPaused(true),
    ]);
    if (!result.ok) throw new Error('系统未确认专用窗口已收起');
    if (process.platform === 'darwin') {
      // Hiding an app alone would bring back ALL previously open sites on
      // unhide. Minimize each owned window so rotation reveals only the next one.
      const ids = await this.windowIds();
      await Promise.all(ids.map(windowId => this.cdp.send('Browser.setWindowBounds', {
        windowId, bounds: { windowState: 'minimized' },
      })));
    }
    return result;
  }

  async closeOwnedBrowser() {
    if (this.connected) await this.cdp.send('Browser.close').catch(() => {});
    this.cdp?.close();
  }
}
