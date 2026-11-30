/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: peak resident memory of a process tree. Samples `ps` until the root process is
// gone, then prints "<peak MB of the whole tree> <peak MB of its largest process>". Rstest runs its
// tests in worker processes, so the tree is what an agent has to fit.
// Usage: node rss_sampler.js <root pid>
const { execFileSync } = require('child_process');

const INTERVAL_MS = 500;
const root = Number(process.argv[2]);
let peakTreeKb = 0;
let peakProcessKb = 0;

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const sample = () => {
  const children = new Map();
  const rssKb = new Map();
  const table = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss='], { encoding: 'utf8' });
  for (const line of table.split('\n')) {
    const [pid, ppid, kb] = line.trim().split(/\s+/).map(Number);
    if (!pid) continue;
    rssKb.set(pid, kb);
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  let treeKb = 0;
  const pending = [root];
  while (pending.length) {
    const pid = pending.pop();
    const kb = rssKb.get(pid) ?? 0;
    treeKb += kb;
    peakProcessKb = Math.max(peakProcessKb, kb);
    pending.push(...(children.get(pid) ?? []));
  }
  peakTreeKb = Math.max(peakTreeKb, treeKb);
};

const timer = setInterval(() => {
  if (isAlive(root)) {
    sample();
    return;
  }
  clearInterval(timer);
  process.stdout.write(`${Math.round(peakTreeKb / 1024)} ${Math.round(peakProcessKb / 1024)}\n`);
}, INTERVAL_MS);
