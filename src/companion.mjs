import { modeFor } from './config.mjs';
import { SessionState } from './state.mjs';
import { setTimeout as delay } from 'node:timers/promises';

export function selectSites(config, lastUrl, random = Math.random) {
  const enabled = config.sites.filter(site => site.enabled);
  if (config.siteMode === 'all' || enabled.length < 2) return enabled;
  if (config.siteMode === 'rotate') {
    const last = enabled.findIndex(site => site.url === lastUrl);
    return [enabled[(last + 1) % enabled.length]];
  }
  const choices = enabled.filter(site => site.url !== lastUrl);
  return [choices[Math.floor(random() * choices.length)]];
}

// Hooks change the desired state synchronously. Slow desktop work is serialized,
// and each async step checks the identity of the break that requested it.
export class Companion {
  state = new SessionState();
  queue = Promise.resolve();
  pending = 0;
  active = null;
  browser = null;
  lastUrl = null;
  lastError = null;
  reason = null;
  focus = null;

  constructor(config, { windows, createBrowser, record, clock = globalThis, now = Date.now, settle = delay }) {
    this.config = config;
    this.state.enabled = config.enabled;
    this.windows = windows;
    this.createBrowser = createBrowser;
    this.record = record;
    this.clock = clock;
    this.now = now;
    this.settle = settle;
  }

  status() {
    const { current, revision } = this.state;
    const active = this.active;
    return {
      enabled: this.state.enabled, mode: this.config.hookMode, antigravityMode: modeFor(this.config, 'antigravity'),
      phase: current?.phase || 'idle', session: current?.session || null,
      provider: current ? current.provider || 'codex' : null,
      stage: active?.stage || (this.pending ? 'returning' : current?.phase || 'idle'),
      delaySince: active?.delaySince ?? null, openAt: active?.openAt || null,
      playingSince: active?.playingSince || null, limitAt: active?.limitAt || null,
      browserPort: this.browser?.port || null, codexCaptured: active?.window?.application === 'codex',
      captured: Boolean(active?.window), focus: this.focus, lastError: this.lastError, reason: this.reason,
      settled: !this.pending && (!active || active.stage === 'playing'), revision,
      browserWarnings: this.browser?.warnings || [],
    };
  }

  enqueue(job) {
    this.pending++;
    this.queue = this.queue.then(job).catch(() => {
      this.lastError = '未能完成窗口操作，请手动检查专用浏览器窗口';
      void this.record({ kind: 'controller_error', code: 'window_operation' });
    }).finally(() => { this.pending--; });
    return this.queue;
  }

  event(event) {
    const provider = event.provider || 'codex';
    if (modeFor(this.config, provider) !== 'live') return { accepted: false, reason: 'probe_mode' };
    if (event.event === 'UserPromptSubmit' && (!this.state.enabled || this.config.snoozeUntil > this.now())) {
      return { accepted: false, reason: 'disabled' };
    }
    if (!this.state.apply(event)) return { accepted: false, reason: 'unrelated_or_duplicate' };
    void this.record({ kind: 'hook', provider, event: event.event });
    if (!this.state.working) {
      this.finish(event.event);
    } else if (!this.active) {
      this.begin(provider, event.time);
    }
    return { accepted: true };
  }

  begin(provider, submittedAt) {
    const config = this.config;
    this.lastError = this.focus = this.reason = null;
    const sites = selectSites(config, this.lastUrl);
    if (!sites.length) { this.state.release(); this.reason = 'no_sites'; return; }
    const openAt = submittedAt + config.openDelaySeconds * 1000;
    const cycle = { provider, config: { ...config, sites }, stage: 'delay', delaySince: submittedAt, openAt };
    this.active = cycle;
    // Capture immediately, before a user can switch from the submitting window.
    this.windows(provider === 'antigravity' ? 'DiscoverAntigravity' : 'Discover').then(snapshot => {
      if (this.active !== cycle) return;
      cycle.window = snapshot.windows.find(window => window.isForeground);
      if (!cycle.window) return this.skip('not_foreground');
      const open = () => {
        if (this.active !== cycle) return;
        cycle.stage = 'opening';
        this.enqueue(() => this.open(cycle));
      };
      if (openAt <= this.now()) open();
      else cycle.timer = this.clock.setTimeout(open, openAt - this.now());
    }).catch(() => {
      if (this.active === cycle) this.skip('capture_error', '未能识别发起任务的窗口，请检查系统窗口助手');
    });
  }

  async open(cycle) {
    const current = () => this.active === cycle;
    if (!current()) return;
    try {
      if (cycle.config.openDelaySeconds > 0) {
        const check = await this.sourceForeground(cycle);
        if (!current()) return;
        if (!check) return this.skip('switched_app');
      }
      this.browser ??= this.createBrowser(cycle.config);
      const browser = this.browser;
      browser.config = cycle.config;
      browser.warnings = [];
      cycle.touched = true;
      await browser.prepareSites(current, true);
      if (!current()) return;
      // Windows can briefly activate a newly created Edge window even when
      // requested in the background. Only accept windows of this exact instance.
      const source = await this.windows('Inspect', cycle.window);
      if (!current()) return;
      if (!source.isForeground) {
        const owned = await browser.ownsForeground();
        if (current() && !owned) {
          const finalCheck = await this.sourceForeground(cycle);
          if (current() && !finalCheck) return this.skip('switched_app');
        }
      }
      if (!current()) return;
      cycle.shown = true;
      await browser.show(current);
      if (!current()) return;
      cycle.playingSince = this.now();
      cycle.stage = 'playing';
      if (cycle.config.siteMode !== 'all') this.lastUrl = cycle.config.sites[0].url;
      void this.record({ kind: 'break_start', provider: cycle.provider });
      if (cycle.config.maxBreakMinutes) {
        cycle.limitAt = cycle.playingSince + cycle.config.maxBreakMinutes * 60000;
        cycle.timer = this.clock.setTimeout(() => {
          if (current()) this.pause('time_limit');
        }, cycle.limitAt - this.now());
      }
      this.watch(cycle);
    } catch {
      if (current()) this.skip('open_error', '打开专用窗口失败，请检查浏览器、网站配置及应用窗口');
    }
  }

  async sourceForeground(cycle) {
    const check = await this.windows('Inspect', cycle.window);
    if (check.isForeground || check.isMinimized || this.active !== cycle) return check.isForeground;
    // Explorer sometimes owns the foreground for a frame while switching windows.
    // Give the transition a chance to settle without ever requesting focus.
    await this.settle(180);
    return this.active === cycle && (await this.windows('Inspect', cycle.window)).isForeground;
  }

  watch(cycle) {
    cycle.watch = this.clock.setTimeout(async () => {
      if (this.active !== cycle) return;
      try {
        if (cycle.limitAt && this.now() >= cycle.limitAt) return this.pause('time_limit');
        if (this.browser.connected === false || this.browser.enabledTargets?.().size === 0) return this.pause('browser_closed');
        await this.windows('Inspect', cycle.window);
        if (this.active === cycle) this.watch(cycle);
      } catch {
        if (this.active === cycle) this.pause('source_closed');
      }
    }, 15000);
  }

  skip(reason, message = null) {
    this.lastError = message;
    void this.record({ kind: message ? 'controller_error' : 'break_skipped', provider: this.active?.provider, reason });
    this.state.release();
    this.finish(reason);
  }

  finish(reason) {
    const cycle = this.active;
    if (!cycle) return;
    this.active = null;
    this.reason = reason;
    this.clock.clearTimeout(cycle.timer);
    this.clock.clearTimeout(cycle.watch);
    if (!cycle.touched) {
      if (reason === 'Stop') void this.record({ kind: 'break_skipped', provider: cycle.provider, reason: 'short_turn' });
      return;
    }
    // Pause now even when a previous call is still waiting for the browser.
    const browser = this.browser;
    void browser.setPaused(true).catch(() => {});
    const finishedAt = this.now();
    this.enqueue(async () => {
      try {
        const result = await browser.hide();
        const mode = cycle.config.focusMode;
        const restore = mode === 'always' || (mode === 'smart' && result?.wasForeground);
        if (!this.active && (cycle.shown || result?.wasForeground) && restore && !['source_closed', 'shutdown'].includes(reason)) {
          this.focus = await this.windows('Focus', cycle.window);
          if (!this.focus.ok) await this.record({ kind: 'focus_not_granted', provider: cycle.provider });
        }
      } finally {
        if (cycle.playingSince != null) {
          const durationSeconds = Math.max(0, Math.round((finishedAt - cycle.playingSince) / 1000));
          await this.record({ kind: 'break_end', provider: cycle.provider, reason, durationSeconds });
        }
      }
    });
  }

  pause(reason = 'manual') {
    this.state.release();
    if (this.active) this.finish(reason);
    else if (this.browser && !this.pending) this.enqueue(() => this.browser.hide());
  }

  reload(config, preferencesOnly = false) {
    this.config = config;
    this.state.enabled = config.enabled;
    if (!preferencesOnly || !config.enabled || config.snoozeUntil > this.now() ||
        (this.active && modeFor(config, this.active.provider) !== 'live')) this.pause('reload');
  }

  async shutdown() {
    this.pause('shutdown');
    await this.queue;
    this.browser?.cdp?.close();
  }
}
