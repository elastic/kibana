/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import assert from 'assert';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { assembleAndBuildImage } from './assemble_image.mjs';
import {
  BENCH_IMAGE_TAG,
  MOCK_ADMIN_PORT,
  MOCK_SERVICES_HOST,
  adminRequest,
  createDockerNetwork,
  createTempDir,
  generateTlsFixtures,
  getPublishedPort,
  removeContainer,
  removeDockerNetwork,
  removeTempDir,
  runDocker,
  waitForAdminReady,
} from './docker_utils.mjs';
import { parseStdoutMarkers } from './parity_assertions.mjs';
import { buildBaseKibanaYaml } from './parity_scenarios.mjs';

const PROFILES = ['es', 'oblt', 'security', 'vectordb'];
const RUNS_PER_PROFILE = 30;
const WALL_MEDIAN_LIMIT_MS = 500;
const CPU_MEDIAN_LIMIT_MS = 300;
const MAX_RSS_LIMIT_MIB = 150;
const TIME_FORMAT = 'METRICS wall_s=%e user_s=%U sys_s=%S max_rss_kb=%M';
const METRICS_PATTERN =
  /METRICS wall_s=([0-9.]+) user_s=([0-9.]+) sys_s=([0-9.]+) max_rss_kb=(\d+)/;

const percentile = (sortedValues, p) => {
  if (sortedValues.length === 0) {
    return 0;
  }
  const index = Math.ceil((p / 100) * sortedValues.length) - 1;
  return sortedValues[Math.max(0, Math.min(sortedValues.length - 1, index))];
};

const summarizeSamples = (samples) => {
  const walls = samples.map((s) => s.wallMs).sort((a, b) => a - b);
  const cpus = samples.map((s) => s.cpuMs).sort((a, b) => a - b);
  const rss = samples.map((s) => s.maxRssMib).sort((a, b) => a - b);
  return {
    runs: samples.length,
    wallP50: percentile(walls, 50),
    wallP95: percentile(walls, 95),
    cpuP50: percentile(cpus, 50),
    cpuP95: percentile(cpus, 95),
    rssP50: percentile(rss, 50),
    rssMax: rss[rss.length - 1] ?? 0,
  };
};

const parseTimeMetrics = (stderr, label) => {
  const match = METRICS_PATTERN.exec(stderr);
  assert.ok(match, `${label}: failed to parse GNU time metrics from stderr:\n${stderr}`);
  const wallMs = Math.round(Number(match[1]) * 1_000);
  const cpuMs = Math.round((Number(match[2]) + Number(match[3])) * 1_000);
  const maxRssMib = Number(match[4]) / 1024;
  return { wallMs, cpuMs, maxRssMib };
};

const runSingleContainerSample = async ({
  imageTag,
  networkName,
  fixturesDir,
  profile,
  iteration,
  adminPort,
}) => {
  const label = `${profile}#${iteration}`;
  await adminRequest(adminPort, 'POST', '/reset', { scenario: 'ok' });

  const kibanaYmlPath = join(fixturesDir, `${profile}.yml`);
  const runResult = await runDocker([
    'run',
    '--rm',
    '--platform',
    'linux/arm64',
    '--cpus=1',
    '--memory=2g',
    '--cpu-shares=128',
    '--network',
    networkName,
    '-v',
    `${fixturesDir}:/fixtures:ro`,
    '-v',
    `${kibanaYmlPath}:/usr/share/kibana/config/kibana.yml:ro`,
    '-e',
    'KBN_MIGRATOR_FAST_PATH_ENABLED=true',
    '-e',
    'NODE_ROLES=["migrator"]',
    '-e',
    'MOCK_FULL_KIBANA_EXIT_CODE=42',
    imageTag,
    '/usr/bin/time',
    '-f',
    TIME_FORMAT,
    '/usr/local/bin/kibana-docker',
  ]);

  assert.strictEqual(
    runResult.exitCode,
    0,
    `${label}: expected exit 0, got ${runResult.exitCode}\nstdout: ${runResult.stdout}\nstderr: ${runResult.stderr}`
  );

  const { ecsLogs, mockKibanaInvocations } = parseStdoutMarkers(runResult.stdout);
  assert.strictEqual(mockKibanaInvocations.length, 0, `${label}: must not invoke mock full Kibana`);
  assert.ok(
    ecsLogs.some(
      (entry) =>
        entry.kibana?.migrator?.execution_path === 'fast_path' &&
        /^Completed all migrations in \d+ms$/.test(entry.message ?? '')
    ),
    `${label}: missing ECS completion log`
  );

  const mockState = await adminRequest(adminPort, 'GET', '/state');
  assert.strictEqual(mockState.nonGetCount, 0, `${label}: non-GET ES requests detected`);
  assert.ok(mockState.otlpRequests.length >= 1, `${label}: missing OTLP export`);

  return parseTimeMetrics(runResult.stderr, label);
};

const formatRow = (name, stats) => {
  const pass =
    stats.wallP50 < WALL_MEDIAN_LIMIT_MS &&
    stats.cpuP50 < CPU_MEDIAN_LIMIT_MS &&
    stats.rssMax < MAX_RSS_LIMIT_MIB;
  return [
    name.padEnd(11),
    String(stats.runs).padStart(4),
    `${stats.wallP50.toFixed(0)}ms`.padStart(9),
    `${stats.wallP95.toFixed(0)}ms`.padStart(9),
    `${stats.cpuP50.toFixed(0)}ms`.padStart(9),
    `${stats.cpuP95.toFixed(0)}ms`.padStart(9),
    `${stats.rssP50.toFixed(1)}MiB`.padStart(10),
    `${stats.rssMax.toFixed(1)}MiB`.padStart(10),
    (pass ? 'PASS' : 'FAIL').padStart(6),
  ].join(' | ');
};

const checkGate2Budgets = (name, stats) => {
  const violations = [];
  if (stats.wallP50 >= WALL_MEDIAN_LIMIT_MS) {
    violations.push(`${name}: median wall ${stats.wallP50}ms >= ${WALL_MEDIAN_LIMIT_MS}ms`);
  }
  if (stats.cpuP50 >= CPU_MEDIAN_LIMIT_MS) {
    violations.push(`${name}: median CPU ${stats.cpuP50}ms >= ${CPU_MEDIAN_LIMIT_MS}ms`);
  }
  if (stats.rssMax >= MAX_RSS_LIMIT_MIB) {
    violations.push(`${name}: max RSS ${stats.rssMax.toFixed(1)}MiB >= ${MAX_RSS_LIMIT_MIB}MiB`);
  }
  return violations;
};

const main = async () => {
  const runId = `${Date.now()}-${process.pid}`;
  const workDir = createTempDir('kbn-gate2-bench-');
  const fixturesDir = join(workDir, 'fixtures');
  const networkName = `kbn-migrator-bench-net-${runId}`;
  const mockContainerName = `kbn-migrator-bench-mock-${runId}`;
  const imageTag = BENCH_IMAGE_TAG;

  try {
    process.stdout.write('[Gate 2] Assembling Linux arm64 container image...\n');
    await assembleAndBuildImage({ workDir, imageTag });

    mkdirSync(fixturesDir, { recursive: true });
    generateTlsFixtures(join(fixturesDir, 'certs'));
    PROFILES.forEach((profile) => {
      writeFileSync(join(fixturesDir, `${profile}.yml`), buildBaseKibanaYaml({ profile }), 'utf8');
    });

    await createDockerNetwork(networkName);
    await runDocker(
      [
        'run',
        '-d',
        '--platform',
        'linux/arm64',
        '--name',
        mockContainerName,
        '--network',
        networkName,
        '--network-alias',
        MOCK_SERVICES_HOST,
        '-p',
        `127.0.0.1::${MOCK_ADMIN_PORT}`,
        '-v',
        `${join(fixturesDir, 'certs')}:/certs:ro`,
        imageTag,
        'node',
        '/usr/local/bin/mock_services.mjs',
      ],
      { throwOnError: true }
    );

    const adminPort = await getPublishedPort(mockContainerName, MOCK_ADMIN_PORT);
    await waitForAdminReady(adminPort);

    process.stdout.write('[Gate 2] Running warmup container...\n');
    await runSingleContainerSample({
      imageTag,
      networkName,
      fixturesDir,
      profile: 'es',
      iteration: 0,
      adminPort,
    });

    const perProfileSamples = {};
    const allSamples = [];

    const iterationIds = Array.from({ length: RUNS_PER_PROFILE }, (_, index) => index + 1);

    for (const profile of PROFILES) {
      process.stdout.write(
        `[Gate 2] Benchmarking profile "${profile}" (${RUNS_PER_PROFILE} runs)...\n`
      );
      const samples = [];
      for (const idx of iterationIds) {
        const sample = await runSingleContainerSample({
          imageTag,
          networkName,
          fixturesDir,
          profile,
          iteration: idx,
          adminPort,
        });
        samples.push(sample);
        allSamples.push(sample);
      }
      perProfileSamples[profile] = samples;
    }

    const header = [
      'Profile'.padEnd(11),
      'Runs'.padStart(4),
      'Wall p50'.padStart(9),
      'Wall p95'.padStart(9),
      'CPU p50'.padStart(9),
      'CPU p95'.padStart(9),
      'RSS p50'.padStart(10),
      'RSS max'.padStart(10),
      'Status'.padStart(6),
    ].join(' | ');
    const divider = '-'.repeat(header.length);

    process.stdout.write(`\n${header}\n${divider}\n`);
    const violations = [];

    PROFILES.forEach((profile) => {
      const stats = summarizeSamples(perProfileSamples[profile]);
      process.stdout.write(`${formatRow(profile, stats)}\n`);
      violations.push(...checkGate2Budgets(profile, stats));
    });

    const aggregateStats = summarizeSamples(allSamples);
    process.stdout.write(`${divider}\n${formatRow('aggregate', aggregateStats)}\n\n`);
    violations.push(...checkGate2Budgets('aggregate', aggregateStats));

    if (violations.length > 0) {
      process.stderr.write(`[Gate 2 FAILED]\n${violations.map((v) => `  - ${v}`).join('\n')}\n`);
      process.exitCode = 1;
    } else {
      process.stdout.write(
        `[Gate 2 PASSED] All ${allSamples.length} runs passed within budget (wall p50 < ${WALL_MEDIAN_LIMIT_MS}ms, CPU p50 < ${CPU_MEDIAN_LIMIT_MS}ms, RSS max < ${MAX_RSS_LIMIT_MIB}MiB)\n`
      );
    }
  } finally {
    await removeContainer(mockContainerName);
    await removeDockerNetwork(networkName);
    removeTempDir(workDir);
  }
};

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
  process.exitCode = 1;
});
