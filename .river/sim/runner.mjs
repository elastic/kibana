/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { listLines, loadRecipes, normalizeIncident, resumeStepMs } from './recipes.mjs';

export const TICK_MS = 2000;
export const KILL_AFTER_MS = 10000;
export const FRESH_MS = 30000;
const BACKOFF = { first: 5000, max: 60000, stable: 120000 };
const RECENT = 10;
const CHAOS_EVERY = { everyMin: 30, everyMax: 90 };
const STATE_ROOT = fileURLToPath(new URL('./state/', import.meta.url));

export function expand(text, vars) {
  return text.replace(/\{([A-Za-z]+)\}/g, (_, key) => {
    if (!Object.hasOwn(vars, key)) throw new Error(`unknown placeholder {${key}}`);
    return String(vars[key]);
  });
}

export const expandArgs = (args, vars) => args.map((arg) => expand(arg, vars));

export function lookbackMinutes(value) {
  const match = /^now-(\d+)([mhd])$/.exec(value);
  if (!match) throw new Error(`lookback must look like now-6h, got ${value}`);
  return Number(match[1]) * { m: 1, h: 60, d: 1440 }[match[2]];
}

/** Returns the next interval boundary after the newest indexed document, within the configured lookback. */
export async function resumeValue(resume, request, now = Date.now) {
  const { index, filter, initial, max, step } = resume;
  const interval = resumeStepMs(step);
  const windowStart = (lookback) => {
    const end = Math.floor(now() / interval) * interval;
    const buckets = Math.max(1, Math.floor((lookbackMinutes(lookback) * 60000) / interval));
    return end - buckets * interval;
  };
  const initialStart = () => new Date(windowStart(initial)).toISOString();
  const indexOptions = 'allow_no_indices=false&ignore_unavailable=true';
  const missingIndex = ({ status, body }) =>
    status === 404 && body?.error?.type === 'index_not_found_exception';
  // The last bulk may have been accepted without becoming searchable before the child stopped.
  const refreshed = await request('POST', `/${index}/_refresh?${indexOptions}`);
  if (missingIndex(refreshed)) return initialStart();
  if (refreshed.status !== 200 || refreshed.body?._shards?.failed > 0) {
    throw new Error(`refresh ${index}: HTTP ${refreshed.status ?? 'unreachable'}`);
  }
  const search = await request(
    'POST',
    `/${index}/_search?${indexOptions}&allow_partial_search_results=false`,
    {
      size: 0,
      ...(filter ? { query: filter } : {}),
      aggs: { latest: { max: { field: '@timestamp' } } },
    }
  );
  if (missingIndex(search)) return initialStart();
  const latest = search.body?.aggregations?.latest?.value;
  if (
    search.status !== 200 ||
    search.body?.timed_out ||
    search.body?._shards?.failed > 0 ||
    (latest !== null && !Number.isFinite(latest))
  ) {
    throw new Error(`find newest document in ${index}: HTTP ${search.status ?? 'unreachable'}`);
  }
  if (latest === null) return initialStart();
  const boundary = (Math.floor(latest / interval) + 1) * interval;
  return new Date(Math.max(windowStart(max ?? initial), boundary)).toISOString();
}

export function pickIncident(entries, rng = Math.random) {
  const free = entries.filter((entry) => !entry.active);
  return free.length ? free[Math.floor(rng() * free.length)] : null;
}

const alive = (proc) => Boolean(proc) && proc.status !== 'exited';
const fresh = (state, now) => Boolean(state) && now - state.updatedAt <= FRESH_MS;

export class Runner {
  constructor({
    recipe,
    vars,
    spawn,
    now = Date.now,
    esRequest,
    store,
    log = () => {},
    killAfter = KILL_AFTER_MS,
  }) {
    Object.assign(this, { recipe, vars, spawn, now, esRequest, store, log, killAfter });
    this.startedAt = now();
    this.baseline = recipe.baseline.map((def) => ({
      def,
      name: def.name,
      suspended: 0,
      proc: null,
      restarts: 0,
      backoff: 0,
      nextStartAt: 0,
    }));
    this.incidents = [];
    this.recent = [];
    this.setup = recipe.setup?.slos?.length ? { status: 'pending' } : { status: 'none' };
  }

  env(def) {
    const heap = this.recipe.heapMb
      ? { NODE_OPTIONS: `--max-old-space-size=${this.recipe.heapMb}` }
      : {};
    return { ...process.env, ...heap, ...(def.env ?? {}) };
  }

  startProc(name, def, extra = [], more = {}) {
    const args = [...expandArgs(def.args, { ...this.vars, ...more }), ...extra];
    const proc = {
      name,
      status: 'running',
      startedAt: this.now(),
      stopAt: null,
      killed: false,
      exit: null,
      endedAt: null,
      handled: false,
    };
    const secrets = [this.vars.esPassword, this.vars.kibanaPassword].filter(Boolean);
    const redactedArgs = secrets.reduce((command, secret) => {
      const url = new URL('http://localhost');
      url.password = secret;
      return command.replaceAll(secret, '***').replaceAll(url.password, '***');
    }, args.join(' '));
    this.log(`start ${name}: node ${redactedArgs}`);
    proc.child = this.spawn(process.execPath, args, {
      env: this.env(def),
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    proc.pid = proc.child.pid ?? null;
    const done = (code, signal) => {
      if (proc.status === 'exited') return;
      proc.status = 'exited';
      proc.exit = { code, signal };
      proc.endedAt = this.now();
    };
    proc.child.on('exit', done);
    proc.child.on('error', (error) => {
      this.log(`${name}: ${error.message}`);
      done(null, 'error');
    });
    return proc;
  }

  stopProc(proc) {
    if (!alive(proc) || proc.status === 'stopping') return;
    proc.status = 'stopping';
    proc.stopAt = this.now();
    this.log(`stop ${proc.name} (pid ${proc.pid})`);
    proc.child.kill('SIGTERM');
  }

  trigger(id, minutes) {
    const def = Object.hasOwn(this.recipe.incidents, id) ? this.recipe.incidents[id] : undefined;
    if (!def) {
      this.log(`trigger: unknown incident ${id}`);
      return null;
    }
    const length = minutes ?? def.minutes;
    const existing = this.incidents.find((item) => item.id === id && item.phase !== 'ending');
    if (existing) {
      if (def.oneShot) {
        this.log(`trigger ${id}: already running`);
        return existing;
      }
      existing.endsAt = this.now() + length * 60000;
      existing.minutes = length;
      this.log(`trigger ${id}: extended to ${length} min`);
      return existing;
    }
    const replaces =
      def.replaces === '*' ? this.baseline.map((item) => item.name) : (def.replaces ?? []);
    // The newer incident wins when two incidents replace the same process.
    for (const other of this.incidents) {
      if (other.phase !== 'ending' && other.replaces.some((name) => replaces.includes(name))) {
        this.beginEnding(other, 'superseded');
      }
    }
    for (const name of replaces) this.baseline.find((item) => item.name === name).suspended++;
    const startedAt = this.now();
    const timeout = def.oneShot ? (def.timeoutMinutes ?? 10) : length;
    const incident = {
      id,
      def,
      phase: 'starting',
      startedAt,
      minutes: length,
      endsAt: startedAt + timeout * 60000,
      oneShot: Boolean(def.oneShot),
      replaces,
      procs: [],
      restarts: 0,
      nextStartAt: 0,
    };
    this.incidents.push(incident);
    this.log(
      `trigger ${id}: ${length} min${replaces.length ? `, replaces ${replaces.join(', ')}` : ''}`
    );
    return incident;
  }

  beginEnding(incident, reason) {
    incident.phase = 'ending';
    incident.reason = reason;
    for (const proc of incident.procs) this.stopProc(proc);
  }

  finalize(incident, result) {
    this.incidents.splice(this.incidents.indexOf(incident), 1);
    for (const name of incident.replaces)
      this.baseline.find((item) => item.name === name).suspended--;
    this.recent.unshift({
      id: incident.id,
      startedAt: incident.startedAt,
      endedAt: this.now(),
      result,
    });
    this.recent.length = Math.min(this.recent.length, RECENT);
    this.log(`incident ${incident.id} ${result}`);
  }

  // Wait for the baseline and superseded incidents to stop writing before starting a replacement.
  blocked(incident) {
    if (
      incident.replaces.some((name) => alive(this.baseline.find((item) => item.name === name).proc))
    )
      return true;
    return this.incidents.some(
      (other) =>
        other !== incident &&
        other.phase === 'ending' &&
        other.procs.some(alive) &&
        other.replaces.some((name) => incident.replaces.includes(name))
    );
  }

  async readControl() {
    for (const { id, data } of await this.store.listControl()) {
      await this.store.removeControl(id);
      if (data?.action === 'trigger') this.trigger(data.incident, data.minutes);
      else this.log(`control ${id}: ignored ${JSON.stringify(data)}`);
    }
  }

  async resumeArgs(item, resume) {
    if (!resume) return [];
    const name = item.name ?? item.id;
    try {
      const from = await resumeValue(resume, this.esRequest, this.now);
      // Synthtrace needs a complete bucket to upload, even when its checkpoint is in the future.
      const readyAt = Date.parse(from) + resumeStepMs(resume.step);
      item.resumeError = null;
      item.resumePending = this.now() < readyAt;
      if (item.resumePending) {
        item.nextStartAt = readyAt;
        this.log(`${name} waiting for the interval starting at ${from}`);
        return null;
      }
      return [resume.flag, from];
    } catch (error) {
      if (item.resumeError !== error.message)
        this.log(`${name} waiting to resume: ${error.message}`);
      item.resumeError = error.message;
      return null;
    }
  }

  async startIncidentProc(incident, stopping) {
    const resume = this.baseline.find(({ name }) => name === incident.def.resumeFrom)?.def.resume;
    const extra = await this.resumeArgs(incident, resume);
    if (!extra || stopping()) return false;
    if (resume && incident.phase === 'starting') {
      incident.endsAt = this.now() + incident.minutes * 60000;
    }
    incident.procs.push(
      this.startProc(incident.id, incident.def, extra, { minutes: Math.ceil(incident.minutes) })
    );
    return true;
  }

  async tickIncidents(now, stopping) {
    for (const incident of [...this.incidents]) {
      for (const proc of incident.procs) this.escalate(proc, now);
      if (
        now >= incident.endsAt &&
        incident.phase !== 'ending' &&
        !(incident.phase === 'starting' && incident.def.resumeFrom)
      )
        this.beginEnding(incident, 'expired');
      if (incident.phase === 'starting' && now >= incident.nextStartAt && !this.blocked(incident)) {
        if (await this.startIncidentProc(incident, stopping)) {
          incident.nextStartAt = 0;
          incident.phase = 'running';
        }
      }
      if (incident.phase === 'running') {
        const proc = incident.procs.at(-1);
        if (proc.status === 'exited') {
          if (incident.oneShot)
            this.finalize(
              incident,
              proc.exit.code === 0
                ? 'completed'
                : `failed (exit ${proc.exit.code ?? proc.exit.signal})`
            );
          else if (incident.restarts >= 5)
            this.finalize(incident, 'failed (process keeps exiting)');
          else if (!incident.nextStartAt) incident.nextStartAt = now + BACKOFF.first;
          else if (
            now >= incident.nextStartAt &&
            (await this.startIncidentProc(incident, stopping))
          ) {
            incident.restarts++;
            incident.nextStartAt = 0;
          }
        }
      }
      if (incident.phase === 'ending' && !incident.procs.some(alive))
        this.finalize(incident, incident.reason);
    }
  }

  escalate(proc, now) {
    if (proc.status === 'stopping' && !proc.killed && now - proc.stopAt >= this.killAfter) {
      proc.killed = true;
      proc.child.kill('SIGKILL');
    }
  }

  async tickBaseline(now, stopping) {
    for (const item of this.baseline) {
      const { proc } = item;
      if (proc) this.escalate(proc, now);
      if (proc?.status === 'exited' && !proc.handled) {
        proc.handled = true;
        if (proc.stopAt === null) {
          item.restarts++;
          item.backoff =
            proc.endedAt - proc.startedAt >= BACKOFF.stable || !item.backoff
              ? BACKOFF.first
              : Math.min(item.backoff * 2, BACKOFF.max);
          item.nextStartAt = proc.endedAt + item.backoff;
          this.log(
            `${item.name} exited (${proc.exit.code ?? proc.exit.signal}); restart in ${item.backoff / 1000} s`
          );
        }
      }
      if (item.suspended > 0) {
        if (alive(proc)) this.stopProc(proc);
        continue;
      }
      if (alive(proc) || now < item.nextStartAt) continue;
      const extra = await this.resumeArgs(item, item.def.resume);
      if (!extra) continue;
      if (stopping()) return;
      item.proc = this.startProc(item.name, item.def, extra);
    }
  }

  async tick(stopping = () => false) {
    await this.readControl();
    const now = this.now();
    await this.tickIncidents(now, stopping);
    await this.tickBaseline(now, stopping);
    await this.store.writeState(this.snapshot());
  }

  snapshot() {
    return {
      recipe: this.recipe.name,
      pid: process.pid,
      startedAt: this.startedAt,
      updatedAt: this.now(),
      setup: this.setup,
      available: Object.entries(this.recipe.incidents).map(([id, def]) => ({
        id,
        minutes: def.minutes,
        oneShot: Boolean(def.oneShot),
      })),
      baseline: this.baseline.map(
        ({ name, proc, restarts, suspended, resumeError, resumePending }) => ({
          name,
          pid: alive(proc) ? proc.pid : null,
          restarts,
          status:
            suspended > 0
              ? 'suspended'
              : resumeError || resumePending
                ? 'waiting-to-resume'
                : proc?.status === 'exited'
                  ? 'backoff'
                  : (proc?.status ?? 'starting'),
        })
      ),
      incidents: this.incidents.map(
        ({ id, phase, startedAt, endsAt, minutes, oneShot, replaces }) => ({
          id,
          phase,
          startedAt,
          endsAt,
          minutes,
          oneShot,
          replaces,
        })
      ),
      recent: this.recent,
    };
  }

  /** Stops every child and escalates to SIGKILL when the grace period expires. */
  async shutdown() {
    const procs = [
      ...this.baseline.map((item) => item.proc),
      ...this.incidents.flatMap((item) => item.procs),
    ].filter(alive);
    for (const proc of procs) this.stopProc(proc);
    const deadline = this.now() + this.killAfter;
    while (procs.some(alive)) {
      if (this.now() >= deadline) {
        for (const proc of procs.filter(alive)) proc.child.kill('SIGKILL');
        break;
      }
      await sleep(100);
    }
  }
}

function freeIncidentEntries(states, now) {
  return states
    .filter(({ state }) => fresh(state, now))
    .flatMap(({ recipe, state }) =>
      state.available.map(({ id }) => ({
        recipe,
        id,
        active: state.incidents.some((incident) => incident.id === id),
      }))
    );
}

export class Chaos {
  constructor({ store, now = Date.now, rng = Math.random, log = () => {} }) {
    Object.assign(this, { store, now, rng, log });
    this.nextAt = null;
    this.fired = 0;
    this.last = null;
  }

  interval(config) {
    return (config.everyMin + this.rng() * (config.everyMax - config.everyMin)) * 60000;
  }

  async tick() {
    const config = (await this.store.readConfig()) ?? CHAOS_EVERY;
    const now = this.now();
    if (
      this.nextAt === null ||
      (this.config &&
        (this.config.everyMin !== config.everyMin || this.config.everyMax !== config.everyMax))
    ) {
      this.nextAt = now + this.interval(config);
    }
    this.config = config;
    let skipped = null;
    if (now >= this.nextAt) {
      const pick = pickIncident(freeIncidentEntries(await this.store.readStates(), now), this.rng);
      if (pick) {
        await this.store.writeControl(pick.recipe, { action: 'trigger', incident: pick.id });
        this.fired++;
        this.last = { recipe: pick.recipe, incident: pick.id, at: now };
        this.log(`chaos: ${pick.recipe}/${pick.id}`);
      } else {
        skipped = 'no running recipe has a free incident';
        this.log(`chaos: ${skipped}`);
      }
      this.nextAt = now + this.interval(config);
    }
    await this.store.writeState({
      on: true,
      pid: process.pid,
      updatedAt: now,
      everyMin: config.everyMin,
      everyMax: config.everyMax,
      nextAt: this.nextAt,
      fired: this.fired,
      last: this.last,
      skipped,
    });
  }
}

export function simVars(env = process.env) {
  const {
    RIVER_SIM_ES_URL: esUrl = 'http://localhost:9200',
    RIVER_SIM_ES_USER: esUser = 'elastic',
    RIVER_SIM_ES_PASSWORD: esPassword = 'changeme',
    RIVER_SIM_KIBANA_URL: kibanaUrl = 'http://localhost:5601',
    RIVER_SIM_KIBANA_USER: kibanaUser = 'elastic',
    RIVER_SIM_KIBANA_PASSWORD: kibanaPassword = 'changeme',
  } = env;
  const target = (url, user, password) => {
    const address = new URL(url);
    address.username = user;
    address.password = password;
    return address.href;
  };
  return {
    esUrl,
    esUser,
    esPassword,
    esTarget: target(esUrl, esUser, esPassword),
    kibanaUrl,
    kibanaUser,
    kibanaPassword,
    kibanaTarget: target(kibanaUrl, kibanaUser, kibanaPassword),
  };
}

function httpRequest({ url, user, password }, method, path, body) {
  return new Promise((resolve) => {
    const target = new URL(`${url.replace(/\/$/, '')}${path}`);
    const secure = target.protocol === 'https:';
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers = {
      Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`,
      'kbn-xsrf': 'river-sim',
      ...(payload === undefined
        ? {}
        : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }),
    };
    const failed = (error) => resolve({ status: null, body: error.message });
    const request = (secure ? https : http).request(
      target,
      {
        method,
        timeout: 30000,
        headers,
        ...(secure ? { rejectUnauthorized: false } : {}),
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('error', failed);
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = text;
          try {
            parsed = JSON.parse(text);
          } catch {
            // The endpoint can return a plain-text error.
          }
          resolve({ status: response.statusCode, body: parsed });
        });
      }
    );
    request.on('timeout', () => request.destroy(new Error('timed out')));
    request.on('error', failed);
    request.end(payload);
  });
}

const minutesOf = ({ value, unit }) => value * { m: 1, h: 60, d: 1440 }[unit];
const sloWindows = (slo, rule) =>
  rule.windows.map((window, index) => ({
    id: `${slo.id}-w${index + 1}`,
    actionGroup: 'slo.burnRate.alert',
    ...window,
    maxBurnRateThreshold: Math.floor(
      (Number(slo.timeWindow.duration.replace(/\D/g, '')) * 1440) / minutesOf(window.longWindow)
    ),
  }));

/** Creates missing SLOs and burn rate rules using fixed IDs. */
export async function setupSlos({ recipe, request, log = () => {} }) {
  const done = [];
  for (const { rule, ...slo } of recipe.setup.slos) {
    const got = await request('GET', `/api/observability/slos/${encodeURIComponent(slo.id)}`);
    if (got.status === 404) {
      const created = await request('POST', '/api/observability/slos', slo);
      if (created.status !== 200)
        throw new Error(
          `create SLO ${slo.id}: HTTP ${created.status} ${JSON.stringify(created.body).slice(0, 300)}`
        );
      log(`created SLO ${slo.id}`);
    } else if (got.status !== 200) {
      throw new Error(
        `get SLO ${slo.id}: HTTP ${got.status} ${JSON.stringify(got.body).slice(0, 300)}`
      );
    }
    if (!rule) {
      done.push({ slo: slo.id });
      continue;
    }
    const ruleId = `${slo.id}-burn-rate`;
    const rulePath = `/api/alerting/rule/${encodeURIComponent(ruleId)}`;
    const existingRule = await request('GET', rulePath);
    if (existingRule.status === 404) {
      const made = await request('POST', rulePath, {
        name: `${slo.name} burn rate`,
        rule_type_id: 'slo.rules.burnRate',
        consumer: 'slo',
        schedule: { interval: '1m' },
        tags: ['river-sim'],
        actions: [],
        enabled: true,
        params: { sloId: slo.id, windows: sloWindows(slo, rule) },
      });
      if (made.status !== 200)
        throw new Error(
          `create rule ${ruleId}: HTTP ${made.status} ${JSON.stringify(made.body).slice(0, 300)}`
        );
      log(`created rule ${ruleId}`);
    } else if (existingRule.status !== 200) {
      throw new Error(`get rule ${ruleId}: HTTP ${existingRule.status}`);
    }
    done.push({ slo: slo.id, rule: ruleId });
  }
  return done;
}

/** Waits until the backfill catches up with the clock so the SLO transforms can see it. */
export async function waitForData({
  waitFor,
  request,
  now = Date.now,
  wait = sleep,
  log = () => {},
  interval = 5000,
  timeout = 15 * 60000,
}) {
  const end = now() + timeout;
  for (;;) {
    const found = await request('POST', `/${waitFor.index}/_search`, {
      size: 0,
      ...(waitFor.filter ? { query: waitFor.filter } : {}),
      aggs: { latest: { max: { field: waitFor.field ?? '@timestamp' } } },
    });
    const latest = found.body?.aggregations?.latest?.value;
    if (found.status === 200 && latest && now() - latest <= waitFor.freshSeconds * 1000) {
      log(`setup: fresh data in ${waitFor.index} through ${new Date(latest).toISOString()}`);
      return true;
    }
    if (now() >= end) {
      log(
        `setup: no fresh data in ${waitFor.index} after ${timeout / 60000} min; creating the SLOs anyway`
      );
      return false;
    }
    await wait(interval);
  }
}

export async function runSetup(
  runner,
  { request, esRequest },
  { attempts = 90, delay = 10000, wait = sleep, interval = 5000, timeout } = {}
) {
  const { waitFor } = runner.recipe.setup;
  if (waitFor && esRequest) {
    runner.setup = { status: 'waiting-for-data' };
    await waitForData({
      waitFor,
      request: esRequest,
      now: runner.now,
      wait,
      log: runner.log,
      interval,
      timeout,
    });
  }
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const slos = await setupSlos({ recipe: runner.recipe, request, log: runner.log });
      runner.setup = { status: 'ok', slos, at: runner.now() };
      return true;
    } catch (error) {
      runner.setup = { status: 'retrying', attempt, error: error.message };
      runner.log(`setup attempt ${attempt}: ${error.message}`);
      if (attempt < attempts) await wait(delay);
    }
  }
  runner.setup = { ...runner.setup, status: 'failed' };
  return false;
}

async function writeAtomic(path, data) {
  const temp = `${path}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(temp, JSON.stringify(data));
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Reads and writes state and control files for a service. */
export function fileStore(root, recipe) {
  const dir = join(root, recipe);
  const stateFile = join(dir, 'state.json');
  const configFile = join(dir, 'config.json');
  return {
    readState: () => readJson(stateFile),
    writeState: (data) => writeAtomic(stateFile, data),
    removeState: () => rm(stateFile, { force: true }),
    async listControl() {
      const control = join(dir, 'control');
      const names = await readdir(control).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      return Promise.all(
        names
          .filter((name) => name.endsWith('.json'))
          .sort()
          .map(async (id) => {
            try {
              return { id, data: await readJson(join(control, id)) };
            } catch (error) {
              if (error instanceof SyntaxError) return { id, data: null };
              throw error;
            }
          })
      );
    },
    removeControl: (id) => rm(join(dir, 'control', id), { force: true }),
    readConfig: () => readJson(configFile),
    writeConfig: (data) => writeAtomic(configFile, data),
    async readStates() {
      const found = await Promise.all(
        Object.keys(loadRecipes()).map(async (name) => ({
          recipe: name,
          state: await readJson(join(root, name, 'state.json')),
        }))
      );
      return found.filter(({ state }) => state);
    },
    writeControl: (target, data) =>
      writeAtomic(join(root, target, 'control', `${Date.now()}-${randomUUID()}.json`), data),
  };
}

const COMMANDS = ['list', 'status', 'trigger', 'chaos', 'run'];
const TRIGGER_USAGE = 'usage: runner.mjs trigger <recipe>/<incident> | random [--minutes M]';
const CHAOS_USAGE = 'usage: runner.mjs chaos on [--every 30-90] | off | run --port N';
const positive = (input, flag, max) => {
  const value = Number(input);
  if (!/^\d+(\.\d+)?$/.test(input) || !(value > 0) || value > max) {
    throw new Error(`--${flag} takes a number above 0 and up to ${max}, got ${input}`);
  }
  return value;
};

export function parseSimArgs(args, recipes = loadRecipes()) {
  const {
    positionals: [command, ...rest],
    values,
  } = parseArgs({
    args,
    allowPositionals: true,
    options: { minutes: { type: 'string' }, every: { type: 'string' }, port: { type: 'string' } },
  });
  if (!COMMANDS.includes(command))
    throw new Error(`runner.mjs takes one of ${COMMANDS.join(', ')}`);
  const { minutes, every, port } = values;
  const runsService = command === 'run' || (command === 'chaos' && rest[0] === 'run');
  if (minutes !== undefined && command !== 'trigger')
    throw new Error('--minutes applies to trigger');
  if (every !== undefined && !(command === 'chaos' && rest[0] === 'on'))
    throw new Error('--every applies to chaos on');
  if (port !== undefined && !runsService) throw new Error('--port applies to run or chaos run');
  const knownRecipe = (name) => {
    if (!Object.hasOwn(recipes, name)) {
      throw new Error(
        `unknown recipe: ${name} (use ${Object.keys(recipes).join(', ')}; runner.mjs list shows the incidents)`
      );
    }
    return name;
  };
  if (runsService) {
    if (rest.length !== 1 || !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
      throw new Error(command === 'run' ? 'usage: runner.mjs run <recipe> --port N' : CHAOS_USAGE);
    }
    return {
      command: 'run',
      recipe: command === 'chaos' ? 'chaos' : knownRecipe(rest[0]),
      port: Number(port),
    };
  }
  if (command === 'list' || command === 'status') {
    if (rest.length) throw new Error(`runner.mjs ${command} takes no arguments`);
    return { command };
  }
  if (command === 'trigger') {
    if (rest.length !== 1) throw new Error(TRIGGER_USAGE);
    const duration = minutes === undefined ? null : positive(minutes, 'minutes', 1440);
    if (rest[0] === 'random') return { command, target: 'random', minutes: duration };
    const [recipe, incident, ...extra] = rest[0].split('/');
    if (!recipe || !incident || extra.length) throw new Error(TRIGGER_USAGE);
    const id = normalizeIncident(incident);
    if (!Object.hasOwn(recipes[knownRecipe(recipe)].incidents, id)) {
      throw new Error(
        `unknown incident: ${recipe}/${incident} (${Object.keys(recipes[recipe].incidents).join(', ')})`
      );
    }
    return { command, target: { recipe, incident: id }, minutes: duration };
  }
  if (rest.length !== 1 || !['on', 'off'].includes(rest[0])) throw new Error(CHAOS_USAGE);
  if (rest[0] === 'off') return { command, chaos: 'off' };
  if (every === undefined) return { command, chaos: 'on', config: CHAOS_EVERY };
  const match = /^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/.exec(every);
  if (!match) throw new Error(`--every takes minutes such as 30-90 or 45, got ${every}`);
  const everyMin = positive(match[1], 'every', 1440);
  const everyMax = positive(match[2] ?? match[1], 'every', 1440);
  if (everyMin > everyMax) throw new Error('--every takes MIN-MAX with MIN not above MAX');
  return { command, chaos: 'on', config: { everyMin, everyMax } };
}

const duration = (seconds) => {
  const total = Math.max(0, Math.round(seconds));
  return total >= 3600
    ? `${Math.floor(total / 3600)}h ${String(Math.floor((total % 3600) / 60)).padStart(2, '0')}m`
    : `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`;
};

export function formatStatus(recipes, states, chaos, now) {
  const lines = [];
  const byRecipe = new Map(states.map(({ recipe, state }) => [recipe, state]));
  for (const recipe of Object.keys(recipes)) {
    const state = byRecipe.get(recipe);
    if (!fresh(state, now)) {
      lines.push(`STOPPED  ${recipe}`);
      continue;
    }
    const setup =
      state.setup.status === 'none'
        ? ''
        : `  setup ${state.setup.status}${state.setup.error ? ` (${state.setup.error.slice(0, 120)})` : ''}`;
    const baseline = state.baseline.map((item) => `${item.name} ${item.status}`).join(', ');
    lines.push(`RUNNING  ${recipe}${setup}  baseline: ${baseline || '-'}`);
    for (const incident of state.incidents) {
      let phase = `${duration((incident.endsAt - now) / 1000)} left`;
      if (incident.phase === 'ending') phase = 'ending';
      else if (incident.oneShot) phase = 'replaying';
      lines.push(`  ACTIVE   ${recipe}/${incident.id}  ${phase}`);
    }
    for (const item of state.recent.slice(0, 3)) {
      lines.push(
        `  ended    ${recipe}/${item.id}  ${item.result}  ${duration((now - item.endedAt) / 1000)} ago`
      );
    }
  }
  if (!fresh(chaos, now)) {
    lines.push('CHAOS    off');
  } else {
    const { everyMin, everyMax, nextAt, fired, last, skipped } = chaos;
    const lastIncident = last
      ? `  last ${last.recipe}/${last.incident} ${duration((now - last.at) / 1000)} ago`
      : '';
    lines.push(
      `CHAOS    on  every ${everyMin}-${everyMax} min  next in ${duration((nextAt - now) / 1000)}  fired ${fired}${lastIncident}${skipped ? `  (${skipped})` : ''}`
    );
  }
  return lines;
}

async function riverService(action, print) {
  return new Promise((resolve, reject) => {
    const child = nodeSpawn('river', ['service', action, 'sim-chaos'], { stdio: 'inherit' });
    child.once('error', (error) => {
      if (error.code === 'ENOENT') {
        print(`Run: river service ${action} sim-chaos`);
        resolve();
      } else reject(error);
    });
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`river service ${action} sim-chaos failed (${code ?? signal})`));
    });
  });
}

async function listen(port, readState) {
  const server = http.createServer(async (request, response) => {
    if (request.method !== 'GET' || request.url !== '/') {
      response.writeHead(404).end();
      return;
    }
    try {
      const state = await readState();
      response
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(state ?? {}));
    } catch {
      response.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}

async function waitForStack(es, kibana, log, stopping) {
  let nextLog = 0;
  while (!stopping()) {
    const [health, status] = await Promise.all([
      es('GET', '/_cluster/health'),
      kibana('GET', '/api/status'),
    ]);
    if (health.status === 200 && health.body?.status !== 'red' && status.status === 200) return;
    if (Date.now() >= nextLog) {
      log(
        `waiting for Elasticsearch and Kibana (Elasticsearch ${health.status ?? 'unreachable'}, Kibana ${status.status ?? 'unreachable'})`
      );
      nextLog = Date.now() + 60000;
    }
    await sleep(TICK_MS);
  }
}

async function runService(recipeName, port, recipes, log) {
  const store = fileStore(STATE_ROOT, recipeName);
  const bake = !process.env.RIVER_SANDBOX_ID;
  const server = await listen(port, bake ? () => null : store.readState);
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  if (bake) {
    const close = () => server.close();
    process.once('SIGTERM', close);
    process.once('SIGINT', close);
    return;
  }

  let runner;
  try {
    if (recipeName === 'chaos') {
      runner = new Chaos({ store, log });
    } else {
      const vars = simVars();
      for (const { id } of await store.listControl()) {
        const path = join(STATE_ROOT, recipeName, 'control', id);
        const modified = await stat(path).catch((error) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (modified && Date.now() - modified.mtimeMs > 600000) await store.removeControl(id);
      }
      const kibana = { url: vars.kibanaUrl, user: vars.kibanaUser, password: vars.kibanaPassword };
      const es = { url: vars.esUrl, user: vars.esUser, password: vars.esPassword };
      const request = (method, path, body) => httpRequest(kibana, method, path, body);
      const esRequest = (method, path, body) => httpRequest(es, method, path, body);
      runner = new Runner({
        recipe: recipes[recipeName],
        vars,
        spawn: nodeSpawn,
        esRequest,
        store,
        log,
      });
      await waitForStack(esRequest, request, log, () => stopping);
      if (!stopping && runner.recipe.setup?.slos?.length) {
        runSetup(runner, { request, esRequest }).catch((error) =>
          log(`setup crashed: ${error.message}`)
        );
      }
    }
    log(`started ${recipeName}`);
    while (!stopping) {
      try {
        await runner.tick(() => stopping);
      } catch (error) {
        log(`tick failed: ${error.stack}`);
      }
      if (!stopping) await sleep(TICK_MS);
    }
  } finally {
    log('stopping');
    server.close();
    await runner?.shutdown?.();
    await store.removeState();
  }
  // A background setup request or retry may still have a pending timer.
  process.exit(0);
}

export async function main(
  args,
  {
    root = STATE_ROOT,
    print = (line) => process.stdout.write(`${line}\n`),
    service = riverService,
  } = {}
) {
  const recipes = loadRecipes();
  const options = parseSimArgs(args, recipes);
  const store = fileStore(root, 'chaos');
  switch (options.command) {
    case 'list':
      for (const line of listLines(recipes)) print(line);
      return;
    case 'status':
      for (const line of formatStatus(
        recipes,
        await store.readStates(),
        await store.readState(),
        Date.now()
      ))
        print(line);
      return;
    case 'trigger': {
      let { target } = options;
      if (target === 'random') {
        const pick = pickIncident(freeIncidentEntries(await store.readStates(), Date.now()));
        if (!pick) throw new Error('no running recipe has a free incident');
        target = { recipe: pick.recipe, incident: pick.id };
      }
      const { recipe, incident } = target;
      if (!fresh(await fileStore(root, recipe).readState(), Date.now())) {
        throw new Error(`${recipe} is not running; run river service start sim-${recipe}`);
      }
      await store.writeControl(recipe, { action: 'trigger', incident, minutes: options.minutes });
      const { minutes, resumeFrom } = recipes[recipe].incidents[incident];
      const start = resumeFrom ? ' (swap incidents start at the next interval boundary)' : '';
      print(`Queued ${recipe}/${incident} for ${options.minutes ?? minutes} min${start}`);
      return;
    }
    case 'chaos':
      if (options.chaos === 'on') {
        await store.writeConfig(options.config);
        await service('start', print);
      } else {
        await service('stop', print);
        await store.removeState();
      }
      return;
    case 'run':
      await runService(options.recipe, options.port, recipes, (line) =>
        print(`${new Date().toISOString()} river-sim ${line}`)
      );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`river-sim: ${error.message}\n`);
    process.exit(1);
  });
}
