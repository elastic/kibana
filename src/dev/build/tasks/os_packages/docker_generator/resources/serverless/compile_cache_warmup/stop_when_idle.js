/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Preloaded with `--require` by warmup.sh. Kibana has no Elasticsearch to connect to during the warm-up, so it
// never reaches "ready": stop it once no new modules have been loaded for IDLE_MS, after flushing the compile cache.
const { flushCompileCache } = require('node:module');

const IDLE_MS = 15_000;
const POLL_MS = 1_000;
// Upper bound for slow (emulated) builds; Kibana normally goes idle well before this.
const DEADLINE_MS = 10 * 60_000;
const EXIT_GRACE_MS = 60_000;

const startedAt = Date.now();
let lastCount = 0;
let lastChangeAt = startedAt;

const stop = (reason) => {
  flushCompileCache();
  process.stdout.write(
    `compile cache warm-up: stopping Kibana (${reason}) with ${lastCount} modules loaded\n`
  );
  process.kill(process.pid, 'SIGTERM');
  setTimeout(() => process.exit(0), EXIT_GRACE_MS).unref();
};

const timer = setInterval(() => {
  const now = Date.now();
  const count = Object.keys(require.cache).length;
  if (count !== lastCount) {
    lastCount = count;
    lastChangeAt = now;
  }
  if (now - startedAt > DEADLINE_MS) {
    clearInterval(timer);
    stop('deadline reached');
  } else if (now - lastChangeAt > IDLE_MS) {
    clearInterval(timer);
    stop(`no new modules for ${IDLE_MS / 1000}s`);
  }
}, POLL_MS);
timer.unref();
