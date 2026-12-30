/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  RecipeError,
  listLines,
  loadRecipes,
  normalizeIncident,
  validateRecipe,
} from './recipes.mjs';
import {
  Chaos,
  FRESH_MS,
  Runner,
  expandArgs,
  fileStore,
  formatStatus,
  lookbackMinutes,
  main,
  parseSimArgs,
  pickIncident,
  resumeValue,
  runSetup,
  setupSlos,
  simVars,
} from './runner.mjs';

const RECIPE = {
  name: 'demo',
  description: 'demo',
  heapMb: 512,
  baseline: [
    {
      name: 'a',
      args: ['a.js', '--url={esUrl}', '--pw={esPassword}'],
      resume: {
        flag: '--lookback',
        initial: 'now-6h',
        step: '10s',
        index: 'demo-*',
        filter: { term: { source: 'demo' } },
      },
    },
    { name: 'b', args: ['b.js'] },
  ],
  incidents: {
    swap: {
      description: 'swap all',
      minutes: 10,
      replaces: '*',
      args: ['swap.js', '--m={minutes}'],
    },
    one: { description: 'replace a', minutes: 5, replaces: ['a'], args: ['one.js'] },
    par: { description: 'parallel', minutes: 3, args: ['par.js'] },
    burst: {
      description: 'burst',
      minutes: 30,
      oneShot: true,
      timeoutMinutes: 2,
      args: ['burst.js', '--from=now-{minutes}m'],
    },
  },
};

function harness({ recipe = RECIPE, killAfter = 5000, esRequest = checkpointRequest() } = {}) {
  const clock = { now: 1_000_000 };
  const children = [];
  const logs = [];
  const store = {
    control: [],
    state: null,
    controlSeq: 0,
    writeState: async (data) => {
      store.state = structuredClone(data);
    },
    listControl: async () =>
      store.control.splice(0).map((data) => ({ id: `c${store.controlSeq++}`, data })),
    removeControl: async () => {},
  };
  const runner = new Runner({
    recipe,
    vars: { esUrl: 'https://es:9200', esPassword: 'sekret' },
    store,
    esRequest,
    killAfter,
    now: () => clock.now,
    log: (line) => logs.push(line),
    spawn: (command, args, { env }) => {
      const child = Object.assign(new EventEmitter(), {
        command,
        args,
        env,
        pid: 1000 + children.length,
        signals: [],
        kill(signal) {
          this.signals.push(signal);
        },
        exit(code = 0, signal = null) {
          this.emit('exit', code, signal);
        },
      });
      children.push(child);
      return child;
    },
  });
  const tick = async (ms = 2000) => {
    clock.now += ms;
    await runner.tick();
  };
  return { clock, children, store, logs, runner, tick };
}

async function temporary(t) {
  const root = await mkdtemp(join(tmpdir(), 'river-sim-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('agent command arguments validate scope, ranges, and own recipe and incident keys', () => {
  const parse = (...args) => parseSimArgs(args);
  assert.deepEqual(parse('list'), { command: 'list' });
  assert.deepEqual(parse('status'), { command: 'status' });
  assert.deepEqual(parse('run', 'claims', '--port', '5702'), {
    command: 'run',
    recipe: 'claims',
    port: 5702,
  });
  assert.deepEqual(parse('chaos', 'run', '--port=5704'), {
    command: 'run',
    recipe: 'chaos',
    port: 5704,
  });
  assert.deepEqual(parse('trigger', 'claims/postgres_timeout'), {
    command: 'trigger',
    target: { recipe: 'claims', incident: 'postgres-timeout' },
    minutes: null,
  });
  assert.equal(parse('trigger', 'apm/error-spike', '--minutes', '7.5').minutes, 7.5);
  assert.deepEqual(parse('trigger', 'random', '--minutes=1440'), {
    command: 'trigger',
    target: 'random',
    minutes: 1440,
  });
  assert.deepEqual(parse('chaos', 'on').config, { everyMin: 30, everyMax: 90 });
  assert.deepEqual(parse('chaos', 'on', '--every', '0.5-1').config, { everyMin: 0.5, everyMax: 1 });
  assert.deepEqual(parse('chaos', 'on', '--every=45').config, { everyMin: 45, everyMax: 45 });
  assert.deepEqual(parse('chaos', 'off'), { command: 'chaos', chaos: 'off' });
  assert.throws(() => parse('status', '--minutes', '3'), /--minutes applies to trigger/);
  assert.throws(() => parse('list', 'claims'), /takes no arguments/);
  assert.throws(() => parse('run', 'claims', '--port', '65536'), /usage/);
  assert.throws(() => parse('trigger', 'claims'), /usage: runner.mjs trigger/);
  assert.throws(
    () => parse('trigger', 'claims/postgres-timeout/extra'),
    /usage: runner.mjs trigger/
  );
  assert.throws(
    () => parse('trigger', 'claims/nope'),
    /unknown incident: claims\/nope \(postgres-timeout/
  );
  assert.throws(() => parse('trigger', 'claims/constructor'), /unknown incident/);
  assert.throws(() => parse('trigger', 'constructor/anything'), /unknown recipe/);
  assert.throws(() => parse('trigger', 'x/y'), /unknown recipe: x/);
  for (const minutes of ['0', 'soon', '1441', '-1']) {
    assert.throws(
      () => parse('trigger', 'random', `--minutes=${minutes}`),
      /--minutes takes a number above 0 and up to 1440/
    );
  }
  assert.throws(() => parse('chaos', 'on', '--every', '90-30'), /MIN not above MAX/);
  assert.throws(() => parse('chaos', 'on', '--every', 'often'), /--every takes minutes/);
  assert.throws(() => parse('chaos', 'off', '--every', '5'), /--every applies to chaos on/);
  assert.throws(() => parse('chaos'), /usage: runner.mjs chaos/);
  assert.throws(() => parse('bogus'), /runner.mjs takes one of/);
});

test('agent commands queue only for running recipes and manage chaos configuration', async (t) => {
  const root = await temporary(t);
  const messages = [];
  const actions = [];
  const options = {
    root,
    print: (line) => messages.push(line),
    service: async (action) => {
      actions.push(action);
    },
  };
  const store = fileStore(root, 'claims');
  const trigger = ['trigger', 'claims/postgres_timeout', '--minutes=5'];
  await assert.rejects(main(trigger, options), /claims is not running/);
  const state = {
    updatedAt: Date.now() - FRESH_MS - 1000,
    available: [{ id: 'postgres-timeout' }],
    incidents: [],
  };
  await store.writeState(state);
  await assert.rejects(main(trigger, options), /claims is not running/);
  await assert.rejects(main(['trigger', 'random'], options), /no running recipe/);
  assert.deepEqual(await store.listControl(), []);
  await store.writeState({ ...state, updatedAt: Date.now() });
  await main(trigger, options);
  await main(['trigger', 'random'], options);
  const controls = (await store.listControl()).map(({ data }) => data);
  assert.equal(controls.length, 2);
  assert.ok(controls.every(({ incident }) => incident === 'postgres-timeout'));
  assert.ok(controls.some(({ minutes }) => minutes === 5));
  assert.deepEqual(messages, [
    'Queued claims/postgres-timeout for 5 min (swap incidents start at the next interval boundary)',
    'Queued claims/postgres-timeout for 15 min (swap incidents start at the next interval boundary)',
  ]);
  await main(['chaos', 'on', '--every', '1-2'], options);
  const chaos = fileStore(root, 'chaos');
  assert.deepEqual(await chaos.readConfig(), { everyMin: 1, everyMax: 2 });
  await chaos.writeState({ on: true });
  await main(['chaos', 'off'], options);
  assert.equal(await chaos.readState(), null);
  assert.deepEqual(actions, ['start', 'stop']);
});

test('connection overrides use the six River variables and encode credentials in targets', () => {
  assert.deepEqual(simVars({}), {
    esUrl: 'http://localhost:9200',
    esUser: 'elastic',
    esPassword: 'changeme',
    esTarget: 'http://elastic:changeme@localhost:9200/',
    kibanaUrl: 'http://localhost:5601',
    kibanaUser: 'elastic',
    kibanaPassword: 'changeme',
    kibanaTarget: 'http://elastic:changeme@localhost:5601/',
  });
  const vars = simVars({
    RIVER_SIM_ES_URL: 'https://127.0.0.1:9201',
    RIVER_SIM_ES_USER: 'elastic_serverless',
    RIVER_SIM_ES_PASSWORD: 'p@ss/word',
    RIVER_SIM_KIBANA_URL: 'http://localhost:5602/base',
    RIVER_SIM_KIBANA_USER: 'kibana-user',
    RIVER_SIM_KIBANA_PASSWORD: 'a:b',
  });
  assert.deepEqual(vars, {
    esUrl: 'https://127.0.0.1:9201',
    esUser: 'elastic_serverless',
    esPassword: 'p@ss/word',
    esTarget: 'https://elastic_serverless:p%40ss%2Fword@127.0.0.1:9201/',
    kibanaUrl: 'http://localhost:5602/base',
    kibanaUser: 'kibana-user',
    kibanaPassword: 'a:b',
    kibanaTarget: 'http://kibana-user:a%3Ab@localhost:5602/base',
  });
});

test('shipped recipes load, list and validate, including the clean flag restriction', () => {
  const recipes = loadRecipes();
  assert.deepEqual(Object.keys(recipes), ['apm', 'claims', 'fake-stack']);
  assert.deepEqual(Object.keys(recipes.claims.incidents), [
    'postgres-timeout',
    'fraud-check-timeout',
    'db-oom-crashloop',
    'fraud-check-redis-herring',
  ]);
  assert.deepEqual(Object.keys(recipes['fake-stack'].incidents), [
    'mongodb-outage',
    'bad-deploy',
    'internal-errors',
  ]);
  assert.deepEqual(Object.keys(recipes.apm.incidents), [
    'error-spike',
    'cascading-failure',
    'dns-resolution-failure',
    'faulty-canary-deployment',
    'noisy-neighbor',
  ]);
  assert.equal(recipes['fake-stack'].setup.slos.length, 4);
  assert.ok(
    recipes['fake-stack'].setup.slos.every(
      (slo) => slo.rule.windows.length && slo.tags.includes('river-sim')
    )
  );
  assert.ok(Object.values(recipes).every((recipe) => !JSON.stringify(recipe).includes('--clean')));
  assert.ok(recipes.apm.incidents['cascading-failure'].oneShot);
  assert.ok(recipes.apm.incidents['cascading-failure'].args.includes('--from=now-{minutes}m'));
  assert.ok(!recipes.apm.incidents['cascading-failure'].args.includes('--live'));
  assert.ok(
    recipes.claims.baseline[0].args.includes('--scenarioOpts=scenario=healthy_baseline,seed=42')
  );
  assert.ok(
    recipes.claims.incidents['postgres-timeout'].args.some((arg) =>
      arg.includes('baselineMinutes=0')
    )
  );
  assert.ok(recipes['fake-stack'].baseline[0].args.includes('--install-kibana-assets'));
  const fakeStack = recipes['fake-stack'];
  assert.deepEqual(fakeStack.setup.waitFor.filter, fakeStack.baseline[0].resume.filter);
  for (const incident of Object.values(fakeStack.incidents)) {
    assert.ok(incident.args.includes('river-sim-incident'));
    assert.ok(!incident.args.includes('river-sim'));
  }
  assert.equal(normalizeIncident('Postgres_Timeout'), 'postgres-timeout');
  assert.match(
    listLines().find((line) => line.startsWith('  claims/postgres-timeout')),
    /15 min/
  );
  assert.match(
    listLines().find((line) => line.startsWith('  apm/noisy-neighbor')),
    /replays the last 30 min/
  );
  assert.equal(validateRecipe(structuredClone(RECIPE)).name, 'demo');
  const bad = (mutate, pattern) => {
    const recipe = structuredClone(RECIPE);
    mutate(recipe);
    assert.throws(
      () => validateRecipe(recipe),
      (error) => error instanceof RecipeError && pattern.test(error.message)
    );
  };
  bad((recipe) => {
    recipe.name = 'Bad';
  }, /name must match/);
  bad((recipe) => {
    recipe.heapMb = -1;
  }, /heapMb must be a positive integer/);
  bad((recipe) => {
    recipe.baseline = [];
  }, /baseline needs at least 1/);
  bad((recipe) => {
    recipe.baseline[1].name = 'a';
  }, /invalid or repeated/);
  bad((recipe) => {
    recipe.baseline[0].args.push('{nope}');
  }, /unknown placeholder \{nope\}/);
  bad((recipe) => {
    recipe.baseline[0].args.push('{minutes}');
  }, /cannot use \{minutes\}/);
  bad((recipe) => {
    recipe.baseline[0].resume.initial = '6h';
  }, /resume needs flag, index and initial/);
  bad((recipe) => {
    recipe.baseline[0].resume.step = '0s';
  }, /resume.step needs a positive interval/);
  bad((recipe) => {
    recipe.baseline[0].resume.step = ['10s'];
  }, /resume.step needs a positive interval/);
  bad((recipe) => {
    recipe.incidents.swap.resumeFrom = 'b';
  }, /resumeFrom must name a replaced baseline with a checkpoint/);
  bad((recipe) => {
    recipe.incidents.swap.replaces = ['zzz'];
  }, /replaces must be/);
  bad((recipe) => {
    recipe.incidents.burst.replaces = '*';
  }, /oneShot replay cannot replace/);
  bad((recipe) => {
    recipe.incidents.par.minutes = 0;
  }, /minutes must be a positive number/);
  bad((recipe) => {
    delete recipe.incidents.par.description;
  }, /needs a description/);
  bad((recipe) => {
    recipe.setup = { slos: [{ id: 'short' }] };
  }, /needs 8 to 36/);
  bad((recipe) => {
    recipe.setup = { waitFor: { index: 'x' } };
  }, /setup\.waitFor needs index and freshSeconds/);
  bad((recipe) => {
    recipe.baseline[0].args.push('--clean');
  }, /prohibited flag --clean/);
  bad((recipe) => {
    recipe.baseline[0].resume.flag = '--clean-all';
  }, /prohibited flag --clean-all/);
  bad((recipe) => {
    recipe.incidents.par.args.push('--clean=true');
  }, /prohibited flag --clean=true/);
  assert.throws(
    () => validateRecipe({ ...RECIPE, name: 'other' }, 'demo'),
    /must equal the file name/
  );
});

test('status shows fresh state, active and recent incidents, and chaos', () => {
  const now = 1_000_000;
  const states = [
    {
      recipe: 'claims',
      state: {
        updatedAt: now - 1000,
        setup: { status: 'none' },
        baseline: [{ name: 'healthy', status: 'suspended' }],
        incidents: [{ id: 'postgres-timeout', phase: 'running', endsAt: now + 125_000 }],
        recent: [{ id: 'db-oom-crashloop', result: 'expired', endedAt: now - 90_000 }],
      },
    },
    { recipe: 'apm', state: { updatedAt: now - FRESH_MS - 1 } },
  ];
  const chaos = {
    updatedAt: now - 1000,
    everyMin: 30,
    everyMax: 90,
    nextAt: now + 600_000,
    fired: 2,
    last: { recipe: 'claims', incident: 'postgres-timeout', at: now - 300_000 },
  };
  assert.deepEqual(formatStatus(loadRecipes(), states, chaos, now), [
    'STOPPED  apm',
    'RUNNING  claims  baseline: healthy suspended',
    '  ACTIVE   claims/postgres-timeout  2m 05s left',
    '  ended    claims/db-oom-crashloop  expired  1m 30s ago',
    'STOPPED  fake-stack',
    'CHAOS    on  every 30-90 min  next in 10m 00s  fired 2  last claims/postgres-timeout 5m 00s ago',
  ]);
});

test('helpers expand placeholders, calculate lookback, and choose free incidents', () => {
  assert.deepEqual(expandArgs(['--a={esUrl}', 'x', '{minutes}m'], { esUrl: 'u', minutes: 5 }), [
    '--a=u',
    'x',
    '5m',
  ]);
  assert.throws(() => expandArgs(['{nope}'], {}), /unknown placeholder \{nope\}/);
  assert.equal(lookbackMinutes('now-2d'), 2880);
  assert.throws(() => lookbackMinutes('6h'), /lookback must look like/);
  const entries = [
    { id: 'x', active: true },
    { id: 'y', active: false },
    { id: 'z', active: false },
  ];
  assert.equal(pickIncident(entries, () => 0).id, 'y');
  assert.equal(pickIncident(entries, () => 0.99).id, 'z');
  assert.equal(pickIncident(entries.slice(0, 1)), null);
  assert.equal(pickIncident([]), null);
});

const checkpointRequest =
  (latest = null) =>
  async (_method, path) =>
    path.includes('/_refresh')
      ? { status: 200, body: {} }
      : { status: 200, body: { aggregations: { latest: { value: latest } } } };

test('resume refreshes and searches the writer’s documents, starts after the maximum, and caps downtime', async () => {
  const resume = { ...RECIPE.baseline[0].resume, initial: 'now-1m', max: 'now-6h' };
  const now = new Date('2026-12-30T18:00:00Z').valueOf();
  const latest = now - 9950;
  const calls = [];
  const request = async (...args) => {
    calls.push(args);
    return checkpointRequest(latest)(...args);
  };
  assert.equal(await resumeValue(resume, request, () => now), '2026-12-30T18:00:00.000Z');
  assert.deepEqual(calls, [
    ['POST', '/demo-*/_refresh?allow_no_indices=false&ignore_unavailable=true'],
    [
      'POST',
      '/demo-*/_search?allow_no_indices=false&ignore_unavailable=true&allow_partial_search_results=false',
      {
        size: 0,
        query: { term: { source: 'demo' } },
        aggs: { latest: { max: { field: '@timestamp' } } },
      },
    ],
  ]);
  assert.equal(
    await resumeValue(resume, checkpointRequest(), () => now + 3421),
    '2026-12-30T17:59:00.000Z'
  );
  for (const offset of [0, 50, 9999]) {
    assert.equal(
      await resumeValue(resume, checkpointRequest(now - 10000 + offset), () => now),
      '2026-12-30T18:00:00.000Z'
    );
  }
  assert.equal(
    await resumeValue(resume, checkpointRequest(now), () => now),
    '2026-12-30T18:00:10.000Z'
  );
  assert.equal(
    await resumeValue(resume, checkpointRequest(now - 7 * 3600_000), () => now),
    '2026-12-30T12:00:00.000Z'
  );

  const missing = { status: 404, body: { error: { type: 'index_not_found_exception' } } };
  assert.equal(
    await resumeValue(
      resume,
      async () => missing,
      () => now
    ),
    '2026-12-30T17:59:00.000Z'
  );
  assert.equal(
    await resumeValue(
      resume,
      async (_method, path) => (path.includes('/_refresh') ? { status: 200, body: {} } : missing),
      () => now
    ),
    '2026-12-30T17:59:00.000Z'
  );
  await assert.rejects(
    resumeValue(resume, async () => ({ status: null })),
    /unreachable/
  );
  await assert.rejects(
    resumeValue(resume, async (_method, path) =>
      path.includes('/_refresh') ? { status: 200, body: {} } : { status: 503 }
    ),
    /HTTP 503/
  );
});

test('restart during backfill retries an unavailable Elasticsearch and resumes from indexed data', async () => {
  const recipe = { ...RECIPE, baseline: [RECIPE.baseline[0]] };
  const now = new Date('2026-12-30T18:00:00Z').valueOf();
  let latest = null;
  let available = true;
  const esRequest = async (...args) =>
    available ? checkpointRequest(latest)(...args) : { status: null };
  const first = harness({ recipe, esRequest });
  first.clock.now = now;
  await first.tick(0);
  assert.deepEqual(first.children[0].args.slice(-2), ['--lookback', '2026-12-30T12:00:00.000Z']);
  latest = now - 5 * 3600_000;
  await first.tick();
  first.children[0].exit(0, 'SIGTERM');

  const second = harness({ recipe, esRequest });
  second.clock.now = now + 4000;
  available = false;
  await second.tick(0);
  assert.equal(second.children.length, 0);
  assert.equal(second.store.state.baseline[0].status, 'waiting-to-resume');
  available = true;
  await second.tick();
  assert.deepEqual(second.children[0].args.slice(-2), ['--lookback', '2026-12-30T13:00:10.000Z']);
});

test('the first one-minute start uses a complete bucket when the clock is between boundaries', async () => {
  const baseline = RECIPE.baseline[0];
  const recipe = {
    ...RECIPE,
    baseline: [{ ...baseline, resume: { ...baseline.resume, initial: 'now-1m', step: '1m' } }],
  };
  const h = harness({ recipe });
  h.clock.now = Date.parse('2026-12-30T18:00:03Z');
  await h.tick(0);
  assert.deepEqual(h.children[0].args.slice(-2), ['--lookback', '2026-12-30T17:59:00.000Z']);
});

test('a future checkpoint waits until a complete interval is available', async () => {
  const now = Date.parse('2026-12-30T18:00:00Z');
  const baseline = RECIPE.baseline[0];
  const recipe = {
    ...RECIPE,
    baseline: [{ ...baseline, resume: { ...baseline.resume, step: '1m' } }],
  };
  const h = harness({ recipe, esRequest: checkpointRequest(now + 50100) });
  h.clock.now = now;
  await h.tick(0);
  assert.equal(h.store.state.baseline[0].status, 'waiting-to-resume');
  await h.tick(119999);
  assert.equal(h.children.length, 0);
  await h.tick(1);
  assert.deepEqual(h.children[0].args.slice(-2), ['--lookback', '2026-12-30T18:01:00.000Z']);
});

test('a replacement and its recovered baseline start on consecutive checkpoints', async () => {
  const now = Date.parse('2026-12-30T18:00:00Z');
  let latest = now - 10000;
  const esRequest = (...args) => checkpointRequest(latest)(...args);
  const recipe = {
    ...RECIPE,
    baseline: [RECIPE.baseline[0]],
    incidents: { swap: { ...RECIPE.incidents.swap, resumeFrom: 'a' } },
  };
  const h = harness({ recipe, esRequest });
  h.clock.now = now;
  await h.tick(10000);
  assert.deepEqual(h.children[0].args.slice(-2), ['--lookback', '2026-12-30T18:00:00.000Z']);
  h.runner.trigger('swap', 1);
  await h.tick(0);
  h.children[0].exit(0, 'SIGTERM');
  latest = now + 9999;
  await h.tick(0);
  assert.equal(h.children.length, 1);
  await h.tick(10000);
  assert.deepEqual(h.children[1].args.slice(-2), ['--lookback', '2026-12-30T18:00:10.000Z']);
  await h.tick(60000);
  h.children[1].exit(0, 'SIGTERM');
  latest = now + 69999;
  await h.tick(0);
  assert.deepEqual(h.children[2].args.slice(-2), ['--lookback', '2026-12-30T18:01:10.000Z']);
});

test('baseline expands arguments, applies heap, redacts passwords, and resumes with backoff', async () => {
  const h = harness();
  await h.tick(0);
  assert.deepEqual(
    h.children.map(({ args }) => args),
    [
      ['a.js', '--url=https://es:9200', '--pw=sekret', '--lookback', '1969-12-31T18:16:40.000Z'],
      ['b.js'],
    ]
  );
  assert.ok(
    h.children.every(
      ({ command, env }) =>
        command === process.execPath && env.NODE_OPTIONS === '--max-old-space-size=512'
    )
  );
  assert.ok(
    h.logs.every((line) => !line.includes('sekret')) &&
      h.logs.some((line) => line.includes('--pw=***'))
  );
  assert.deepEqual(
    h.store.state.baseline.map(({ status }) => status),
    ['running', 'running']
  );
  assert.deepEqual(
    h.store.state.available.map(({ id }) => id),
    ['swap', 'one', 'par', 'burst']
  );
  h.children[0].exit(1);
  await h.tick(2000);
  assert.equal(h.children.length, 2);
  assert.equal(h.store.state.baseline[0].status, 'backoff');
  await h.tick(4000);
  assert.deepEqual(h.children[2].args.slice(-2), ['--lookback', '1969-12-31T18:16:40.000Z']);
  assert.equal(h.store.state.baseline[0].restarts, 1);
  h.children[2].exit(1);
  await h.tick(6000);
  assert.equal(h.children.length, 3);
  await h.tick(5000);
  assert.equal(h.children.length, 4);
});

test('swap waits for replaced processes, then restores the baseline when it expires', async () => {
  const h = harness();
  await h.tick(0);
  const [first, second] = h.children;
  h.store.control.push({ action: 'trigger', incident: 'swap', minutes: 4 });
  await h.tick();
  assert.deepEqual([first.signals, second.signals], [['SIGTERM'], ['SIGTERM']]);
  assert.equal(h.children.length, 2);
  assert.deepEqual(
    h.store.state.baseline.map(({ status }) => status),
    ['suspended', 'suspended']
  );
  assert.equal(h.store.state.incidents[0].phase, 'starting');
  first.exit(0, 'SIGTERM');
  second.exit(0, 'SIGTERM');
  await h.tick();
  assert.deepEqual(h.children[2].args, ['swap.js', '--m=4']);
  const [incident] = h.store.state.incidents;
  assert.equal(incident.phase, 'running');
  assert.equal(incident.endsAt - incident.startedAt, 4 * 60000);
  h.clock.now = incident.endsAt;
  await h.tick(0);
  assert.deepEqual(h.children[2].signals, ['SIGTERM']);
  assert.equal(h.store.state.incidents[0].phase, 'ending');
  assert.equal(h.children.length, 3);
  h.children[2].exit(0, 'SIGTERM');
  await h.tick();
  assert.deepEqual(h.store.state.incidents, []);
  assert.equal(h.store.state.recent[0].result, 'expired');
  assert.deepEqual(
    h.children.slice(3).map(({ args }) => args[0]),
    ['a.js', 'b.js']
  );
  assert.deepEqual(
    h.store.state.baseline.map(({ status }) => status),
    ['running', 'running']
  );
});

test('a newer swap supersedes an older one and a process ignoring SIGTERM is killed', async () => {
  const h = harness();
  await h.tick(0);
  h.store.control.push({ action: 'trigger', incident: 'one' });
  await h.tick();
  const [first, second] = h.children;
  assert.deepEqual([first.signals, second.signals], [['SIGTERM'], []]);
  await h.tick(4000);
  assert.deepEqual(first.signals, ['SIGTERM']);
  await h.tick();
  assert.deepEqual(first.signals, ['SIGTERM', 'SIGKILL']);
  first.exit(null, 'SIGKILL');
  await h.tick();
  const one = h.children[2];
  assert.deepEqual(one.args, ['one.js']);
  h.store.control.push({ action: 'trigger', incident: 'swap', minutes: 2 });
  await h.tick();
  assert.deepEqual(one.signals, ['SIGTERM']);
  assert.deepEqual(
    h.store.state.incidents.map(({ id, phase }) => [id, phase]),
    [
      ['one', 'ending'],
      ['swap', 'starting'],
    ]
  );
  assert.equal(h.children.length, 3);
  one.exit(0, 'SIGTERM');
  second.exit(0, 'SIGTERM');
  await h.tick();
  assert.equal(h.store.state.recent[0].result, 'superseded');
  assert.deepEqual(h.children[3].args, ['swap.js', '--m=2']);
  assert.deepEqual(
    h.store.state.baseline.map(({ status }) => status),
    ['suspended', 'suspended']
  );
});

test('parallel incidents extend, unknown commands are ignored, and replays complete, fail or expire', async () => {
  const h = harness();
  await h.tick(0);
  h.store.control.push(
    { action: 'trigger', incident: 'par', minutes: 2 },
    { action: 'trigger', incident: 'constructor' },
    { action: 'wat' }
  );
  await h.tick();
  assert.deepEqual(h.children[2].args, ['par.js']);
  assert.ok(h.logs.some((line) => line.includes('unknown incident constructor')));
  assert.ok(h.logs.some((line) => line.includes('control c2: ignored')));
  const first = h.store.state.incidents[0];
  await h.tick(60000);
  h.store.control.push({ action: 'trigger', incident: 'par', minutes: 5 });
  await h.tick();
  assert.equal(h.children.length, 3);
  assert.equal(h.store.state.incidents.length, 1);
  assert.equal(h.store.state.incidents[0].endsAt, h.clock.now + 5 * 60000);
  assert.ok(h.store.state.incidents[0].endsAt > first.endsAt);
  assert.deepEqual(
    h.store.state.baseline.map(({ status }) => status),
    ['running', 'running']
  );

  h.runner.trigger('burst', 20);
  await h.tick();
  assert.deepEqual(h.children[3].args, ['burst.js', '--from=now-20m']);
  h.runner.trigger('burst');
  await h.tick();
  assert.equal(h.children.length, 4);
  h.children[3].exit();
  await h.tick();
  assert.equal(h.store.state.recent[0].result, 'completed');
  h.runner.trigger('burst');
  await h.tick();
  h.children.at(-1).exit(3);
  await h.tick();
  assert.equal(h.store.state.recent[0].result, 'failed (exit 3)');
  h.runner.trigger('burst');
  await h.tick();
  const hung = h.children.at(-1);
  await h.tick(2 * 60000);
  assert.deepEqual(hung.signals, ['SIGTERM']);
  hung.exit(0, 'SIGTERM');
  await h.tick();
  assert.equal(h.store.state.recent[0].result, 'expired');
});

test('shutdown signals every child and kills one that ignores SIGTERM', async () => {
  const h = harness({ killAfter: 150 });
  await h.tick(0);
  h.runner.trigger('par');
  await h.tick();
  const [first, second, parallel] = h.children;
  const shutdown = h.runner.shutdown();
  first.exit(0, 'SIGTERM');
  second.exit(0, 'SIGTERM');
  h.clock.now += 1000;
  await shutdown;
  assert.deepEqual(parallel.signals, ['SIGTERM', 'SIGKILL']);
  assert.deepEqual([first.signals, second.signals], [['SIGTERM'], ['SIGTERM']]);
});

const SLO = {
  id: 'sim-demo-slo-1',
  name: 'demo',
  indicator: { type: 'sli.kql.custom' },
  timeWindow: { duration: '7d', type: 'rolling' },
  budgetingMethod: 'occurrences',
  objective: { target: 0.95 },
};
const WAIT_FOR = { index: 'demo-*', freshSeconds: 120 };

test('setup creates each SLO and rule once and reports API errors', async () => {
  const rule = {
    windows: [
      {
        burnRateThreshold: 2,
        longWindow: { value: 1, unit: 'h' },
        shortWindow: { value: 5, unit: 'm' },
      },
    ],
  };
  const recipe = {
    setup: {
      slos: [
        { ...SLO, rule },
        { ...SLO, id: 'sim-demo-slo-2' },
      ],
    },
  };
  const existing = new Set();
  const calls = [];
  const request = async (method, path, body) => {
    calls.push([method, path, body]);
    if (method === 'GET') return { status: existing.has(path) ? 200 : 404, body: {} };
    existing.add(path === '/api/observability/slos' ? `${path}/${body.id}` : path);
    return { status: 200, body: {} };
  };
  assert.deepEqual(await setupSlos({ recipe, request }), [
    { slo: SLO.id, rule: `${SLO.id}-burn-rate` },
    { slo: 'sim-demo-slo-2' },
  ]);
  const posts = calls.filter(([method]) => method === 'POST');
  assert.deepEqual(
    posts.map(([, path]) => path),
    [
      '/api/observability/slos',
      '/api/alerting/rule/sim-demo-slo-1-burn-rate',
      '/api/observability/slos',
    ]
  );
  assert.equal(posts[0][2].rule, undefined);
  assert.equal(posts[1][2].rule_type_id, 'slo.rules.burnRate');
  assert.equal(posts[1][2].consumer, 'slo');
  assert.deepEqual(posts[1][2].tags, ['river-sim']);
  assert.deepEqual(posts[1][2].params, {
    sloId: SLO.id,
    windows: [
      {
        id: 'sim-demo-slo-1-w1',
        actionGroup: 'slo.burnRate.alert',
        burnRateThreshold: 2,
        longWindow: { value: 1, unit: 'h' },
        shortWindow: { value: 5, unit: 'm' },
        maxBurnRateThreshold: 168,
      },
    ],
  });
  calls.length = 0;
  await setupSlos({ recipe, request });
  assert.equal(calls.filter(([method]) => method === 'POST').length, 0);
  await assert.rejects(
    setupSlos({ recipe, request: async () => ({ status: 500, body: 'boom' }) }),
    /get SLO sim-demo-slo-1: HTTP 500/
  );
  await assert.rejects(
    setupSlos({
      recipe,
      request: async (method) =>
        method === 'GET' ? { status: 404 } : { status: 400, body: { message: 'bad' } },
    }),
    /create SLO sim-demo-slo-1: HTTP 400/
  );
});

test('setup retries unavailable Kibana and records success or eventual failure', async () => {
  const recipe = { ...RECIPE, setup: { slos: [SLO] } };
  const { runner } = harness({ recipe });
  assert.equal(runner.setup.status, 'pending');
  let calls = 0;
  const waits = [];
  const ok = await runSetup(
    runner,
    {
      request: async () =>
        ++calls < 3 ? { status: null, body: 'ECONNREFUSED' } : { status: 200, body: {} },
    },
    { delay: 5, wait: async (ms) => waits.push(ms) }
  );
  assert.equal(ok, true);
  assert.deepEqual(waits, [5, 5]);
  assert.equal(runner.setup.status, 'ok');
  const failing = harness({ recipe }).runner;
  assert.equal(
    await runSetup(
      failing,
      { request: async () => ({ status: 500, body: 'x' }) },
      {
        attempts: 2,
        wait: async () => {},
      }
    ),
    false
  );
  assert.equal(failing.setup.status, 'failed');
  assert.match(failing.setup.error, /HTTP 500/);
  assert.equal(harness().runner.setup.status, 'none');
});

test('setup waits for fresh data and creates SLOs if the freshness wait times out', async () => {
  const h = harness({ recipe: { ...RECIPE, setup: { waitFor: WAIT_FOR, slos: [SLO] } } });
  const order = [];
  let polls = 0;
  const esRequest = async (method, path, body) => {
    order.push(`es ${method} ${path}`);
    assert.deepEqual(body.aggs.latest, { max: { field: '@timestamp' } });
    polls++;
    return {
      status: 200,
      body: {
        aggregations: {
          latest: { value: polls < 3 ? h.clock.now - 3600_000 : h.clock.now - 30_000 },
        },
      },
    };
  };
  const request = async (method) => {
    order.push(`kibana ${method}`);
    return { status: 200, body: {} };
  };
  const waits = [];
  assert.equal(
    await runSetup(
      h.runner,
      { request, esRequest },
      {
        wait: async (ms) => waits.push(ms),
        interval: 7,
      }
    ),
    true
  );
  assert.deepEqual(waits, [7, 7]);
  assert.deepEqual(order, [
    'es POST /demo-*/_search',
    'es POST /demo-*/_search',
    'es POST /demo-*/_search',
    'kibana GET',
  ]);
  const fallback = harness({ recipe: h.runner.recipe });
  const fallbackRequests = [];
  assert.equal(
    await runSetup(
      fallback.runner,
      {
        request: async (method, path) => {
          fallbackRequests.push([method, path]);
          return { status: method === 'GET' ? 404 : 200, body: {} };
        },
        esRequest: async () => ({
          status: 200,
          body: { aggregations: { latest: { value: null } } },
        }),
      },
      {
        wait: async (ms) => {
          assert.deepEqual(fallbackRequests, []);
          fallback.clock.now += ms;
        },
        interval: 60000,
        timeout: 120000,
      }
    ),
    true
  );
  assert.deepEqual(fallbackRequests, [
    ['GET', `/api/observability/slos/${SLO.id}`],
    ['POST', '/api/observability/slos'],
  ]);
  assert.equal(fallback.runner.setup.status, 'ok');
  assert.ok(
    fallback.logs.includes('setup: no fresh data in demo-* after 2 min; creating the SLOs anyway')
  );
  assert.equal(loadRecipes()['fake-stack'].setup.waitFor.index, 'kbn-data-forge-fake_stack.*');
});

test('chaos skips active incidents and stale recipes, fires, then applies updated intervals', async () => {
  let now = 5_000_000;
  let config = { everyMin: 1, everyMax: 3 };
  let state;
  let states = [
    {
      recipe: 'claims',
      state: {
        updatedAt: now,
        available: [{ id: 'busy' }, { id: 'free' }],
        incidents: [{ id: 'busy' }],
      },
    },
    {
      recipe: 'apm',
      state: { updatedAt: now - FRESH_MS - 1, available: [{ id: 'stale' }], incidents: [] },
    },
  ];
  const controls = [];
  const store = {
    readConfig: async () => config,
    readStates: async () => states,
    writeControl: async (recipe, data) => controls.push([recipe, data]),
    writeState: async (data) => {
      state = data;
    },
  };
  const chaos = new Chaos({ store, rng: () => 0.5, now: () => now });
  await chaos.tick();
  assert.equal(state.nextAt, now + 120000);
  now += 119000;
  await chaos.tick();
  assert.deepEqual(controls, []);
  now += 1000;
  states[0].state.updatedAt = now;
  await chaos.tick();
  assert.deepEqual(controls, [['claims', { action: 'trigger', incident: 'free' }]]);
  assert.deepEqual(state.last, { recipe: 'claims', incident: 'free', at: now });
  assert.equal(state.fired, 1);
  config = { everyMin: 0.01, everyMax: 0.02 };
  await chaos.tick();
  assert.equal(state.nextAt, now + 900);
  states = [];
  now += 900;
  await chaos.tick();
  assert.equal(state.skipped, 'no running recipe has a free incident');
  assert.equal(state.fired, 1);
});

async function startServer(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  if (t) t.after(() => server.close());
  return server;
}

async function prepareProcessTest(t) {
  const root = await temporary(t);
  const recipes = join(root, 'recipes');
  await mkdir(recipes);
  for (const file of ['runner.mjs', 'recipes.mjs']) {
    await copyFile(fileURLToPath(new URL(file, import.meta.url)), join(root, file));
  }
  const runsPath = join(root, 'runs');
  const script = join(root, 'child.cjs');
  await writeFile(
    script,
    [
      "const fs = require('node:fs');",
      "fs.appendFileSync(process.argv[2], process.argv.slice(3).join(' ') + '\\n');",
      "process.on('SIGTERM', () => { fs.appendFileSync(process.argv[2], 'stopped\\n'); process.exit(0); });",
      'setInterval(() => {}, 1000);',
    ].join('\n')
  );
  await writeFile(
    join(recipes, 'demo.json'),
    JSON.stringify({
      name: 'demo',
      description: 'demo',
      baseline: [{ name: 'base', args: [script, runsPath, 'base', '{esUser}'] }],
      incidents: {
        swap: {
          description: 'swap',
          minutes: 0.05,
          replaces: '*',
          args: [script, runsPath, 'swap', '{minutes}'],
        },
      },
    })
  );
  const spawnRunner = async (mode, env) => {
    const probe = await startServer();
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    const proc = spawn(
      process.execPath,
      [join(root, 'runner.mjs'), ...mode, '--port', String(port)],
      {
        env,
        detached: true,
        stdio: ['ignore', 'ignore', 'inherit'],
      }
    );
    t.after(() => {
      if (proc.exitCode === null && proc.signalCode === null) process.kill(-proc.pid, 'SIGKILL');
    });
    return { proc, url: `http://127.0.0.1:${port}/` };
  };
  const readRuns = async () =>
    (await readFile(runsPath, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
  return { root, spawnRunner, readRuns, store: fileStore(join(root, 'state'), 'demo') };
}

async function until(check, description) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${description}`);
}

const fromPort = async (url) =>
  fetch(url)
    .then((response) => response.ok && response.json())
    .catch(() => null);

test(
  'real runner waits for the stack, swaps via a control file, and stops its children on SIGTERM',
  { timeout: 60000 },
  async (t) => {
    const { spawnRunner, readRuns, store } = await prepareProcessTest(t);
    const hits = [];
    let ready = false;
    const api = await startServer(t, (request, response) => {
      hits.push(request.url);
      assert.equal(request.headers['kbn-xsrf'], 'river-sim');
      response.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' }).end('{}');
    });
    const endpoint = `http://127.0.0.1:${api.address().port}`;
    const { proc, url } = await spawnRunner(['run', 'demo'], {
      ...process.env,
      RIVER_SANDBOX_ID: 'test',
      RIVER_SIM_ES_USER: 'test-user',
      RIVER_SIM_ES_URL: endpoint,
      RIVER_SIM_KIBANA_URL: endpoint,
    });
    assert.deepEqual(await until(() => fromPort(url), 'readiness port'), {});
    await until(
      () => hits.includes('/_cluster/health') && hits.includes('/api/status'),
      'stack probes'
    );
    assert.deepEqual(await readRuns(), []);
    ready = true;
    await until(async () => (await readRuns()).includes('base test-user'), 'baseline');
    assert.equal((await fromPort(url)).baseline[0].status, 'running');
    await store.writeControl('demo', { action: 'trigger', incident: 'swap', minutes: 0.05 });
    await until(async () => (await readRuns()).includes('swap 1'), 'incident');
    assert.deepEqual(await store.listControl(), []);
    assert.equal((await store.readState()).incidents[0].id, 'swap');
    await until(
      async () => (await readRuns()).filter((line) => line === 'base test-user').length === 2,
      'baseline recovery'
    );
    const state = await store.readState();
    assert.deepEqual(state.incidents, []);
    const exited = once(proc, 'exit');
    proc.kill('SIGTERM');
    assert.deepEqual(await exited, [0, null]);
    assert.deepEqual(await readRuns(), [
      'base test-user',
      'stopped',
      'swap 1',
      'stopped',
      'base test-user',
      'stopped',
    ]);
    assert.equal(await store.readState(), null);
  }
);

test(
  'image preparation serves the port without connecting to the stack, starting children, or writing state',
  { timeout: 20000 },
  async (t) => {
    const { root, spawnRunner, readRuns } = await prepareProcessTest(t);
    const requests = [];
    const api = await startServer(t, (request, response) => {
      requests.push(request.url);
      response.writeHead(200).end('{}');
    });
    const endpoint = `http://127.0.0.1:${api.address().port}`;
    const env = { ...process.env, RIVER_SIM_ES_URL: endpoint, RIVER_SIM_KIBANA_URL: endpoint };
    delete env.RIVER_SANDBOX_ID;
    const recipe = await spawnRunner(['run', 'demo'], env);
    const chaos = await spawnRunner(['chaos', 'run'], env);
    for (const { url } of [recipe, chaos]) {
      assert.deepEqual(await until(() => fromPort(url), 'bake readiness port'), {});
    }
    for (const { proc } of [recipe, chaos]) {
      const exited = once(proc, 'exit');
      proc.kill('SIGTERM');
      assert.deepEqual(await exited, [0, null]);
    }
    assert.deepEqual(requests, []);
    assert.deepEqual(await readRuns(), []);
    assert.ok(!(await readdir(root)).includes('state'));
  }
);
