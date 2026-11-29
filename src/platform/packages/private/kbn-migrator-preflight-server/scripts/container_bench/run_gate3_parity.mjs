/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import assert from 'assert';
import { writeFileSync } from 'fs';
import { join } from 'path';
import { assembleAndBuildImage } from './assemble_image.mjs';
import {
  BENCH_IMAGE_TAG,
  MOCK_ADMIN_PORT,
  MOCK_SERVICES_HOST,
  adminRequest,
  createDockerNetwork,
  createTempDir,
  getPublishedPort,
  removeContainer,
  removeDockerNetwork,
  removeTempDir,
  runDocker,
  sleep,
  spawnDocker,
  waitForAdminReady,
} from './docker_utils.mjs';
import {
  assertFailClosedFallback,
  assertLauncherBypass,
  assertVerifiedNoop,
  parseStdoutMarkers,
} from './parity_assertions.mjs';
import { computeExpectedPrefixes, prepareParityFixtures } from './parity_fixtures.mjs';
import { buildBaseKibanaYaml, buildParityScenarios } from './parity_scenarios.mjs';

const resolveFastPathEnvEntry = (scenario) => {
  if (scenario.kind !== 'bypass') {
    return { KBN_MIGRATOR_FAST_PATH_ENABLED: 'true' };
  }
  return scenario.fastPathEnv !== undefined
    ? { KBN_MIGRATOR_FAST_PATH_ENABLED: scenario.fastPathEnv }
    : {};
};

const runSignalScenario = async ({ scenario, imageTag, networkName, fixturesDir, adminPort }) => {
  await adminRequest(adminPort, 'POST', '/reset', { scenario: 'slow_for_signal' });
  const containerName = `kbn-sig-${scenario.signal.toLowerCase()}-${Date.now()}`;
  const ymlName = `${scenario.name}.yml`;
  writeFileSync(join(fixturesDir, ymlName), buildBaseKibanaYaml({ profile: 'es' }), 'utf8');

  const child = spawnDocker([
    'run',
    '--rm',
    '--platform',
    'linux/arm64',
    '--name',
    containerName,
    '--network',
    networkName,
    '-v',
    `${fixturesDir}:/fixtures:ro`,
    '-e',
    'KBN_MIGRATOR_FAST_PATH_ENABLED=true',
    '-e',
    'NODE_ROLES=["migrator"]',
    '-e',
    'MOCK_FULL_KIBANA_EXIT_CODE=42',
    imageTag,
    '/usr/local/bin/kibana-docker',
    '-c',
    `/fixtures/${ymlName}`,
  ]);

  const stdoutChunks = [];
  const stderrChunks = [];
  child.stdout.on('data', (c) => stdoutChunks.push(c));
  child.stderr.on('data', (c) => stderrChunks.push(c));

  const exitPromise = new Promise((resolveExit) => {
    child.on('close', (code) => resolveExit(code ?? 1));
  });

  const waitUntilInFlight = async (remaining) => {
    const state = await adminRequest(adminPort, 'GET', '/state');
    if (state.inFlightSlowRequests >= 1) {
      return;
    }
    if (remaining <= 1) {
      throw new Error(`${scenario.name}: preflight never reached slow mock ES endpoint`);
    }
    await sleep(50);
    return waitUntilInFlight(remaining - 1);
  };

  try {
    await waitUntilInFlight(100);
    const signalSentAt = performance.now();
    await runDocker(['kill', `--signal=${scenario.signal}`, containerName], { throwOnError: true });
    const exitCode = await Promise.race([exitPromise, sleep(5_000).then(() => 'TIMEOUT')]);
    const elapsedMs = Math.round(performance.now() - signalSentAt);
    const stdout = Buffer.concat(stdoutChunks).toString('utf8');
    const stderr = Buffer.concat(stderrChunks).toString('utf8');

    assert.notStrictEqual(
      exitCode,
      'TIMEOUT',
      `${scenario.name}: container hung after ${scenario.signal}`
    );
    assert.strictEqual(
      exitCode,
      scenario.expectedExitCode,
      `${scenario.name}: expected exit ${scenario.expectedExitCode}, got ${exitCode} (${elapsedMs}ms)\nstdout: ${stdout}\nstderr: ${stderr}`
    );
    const { mockKibanaInvocations } = parseStdoutMarkers(stdout);
    assert.strictEqual(
      mockKibanaInvocations.length,
      0,
      `${scenario.name}: must NOT boot full Kibana on ${scenario.signal}`
    );
  } finally {
    await removeContainer(containerName);
  }
};

const runStandardScenario = async ({
  scenario,
  imageTag,
  networkName,
  fixturesDir,
  adminPort,
  manifest,
  rootPackageVersion,
}) => {
  await adminRequest(adminPort, 'POST', '/reset', { scenario: scenario.esScenario ?? 'ok' });
  const ymlName = `${scenario.name}.yml`;
  writeFileSync(
    join(fixturesDir, ymlName),
    buildBaseKibanaYaml({
      profile: scenario.profile ?? 'es',
      esHosts: scenario.esHosts,
      tlsYaml: scenario.tlsYaml,
      otlpProtocol: scenario.otlpProtocol ?? 'http',
      extraYaml: scenario.extraYaml ?? '',
    }),
    'utf8'
  );

  const envMap = {
    ...resolveFastPathEnvEntry(scenario),
    NODE_ROLES: scenario.nodeRoles ?? '["migrator"]',
    MOCK_FULL_KIBANA_EXIT_CODE: '42',
    ...(scenario.customManifestFixture
      ? { KBN_MIGRATOR_MANIFEST_PATH: `/fixtures/${scenario.customManifestFixture}` }
      : {}),
    ...(scenario.manifestPathOverride
      ? { KBN_MIGRATOR_MANIFEST_PATH: scenario.manifestPathOverride }
      : {}),
    ...(scenario.extraEnv ?? {}),
  };

  const envFlags = Object.entries(envMap).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
  const keystoreMount = scenario.mountKeystore
    ? ['-v', `${join(fixturesDir, 'locked.keystore')}:/usr/share/kibana/data/kibana.keystore:ro`]
    : [];
  const entrypointCmd = scenario.directBinKibana
    ? ['/usr/share/kibana/bin/kibana']
    : ['/usr/local/bin/kibana-docker'];
  const configArgs = scenario.extraArgs?.[0] === 'profiler' ? [] : ['-c', `/fixtures/${ymlName}`];
  const cmdArgs = [...entrypointCmd, ...configArgs, ...(scenario.extraArgs ?? [])];

  const runResult = await runDocker([
    'run',
    '--rm',
    '--platform',
    'linux/arm64',
    '--network',
    networkName,
    '-v',
    `${fixturesDir}:/fixtures:ro`,
    ...keystoreMount,
    ...envFlags,
    imageTag,
    ...cmdArgs,
  ]);
  const mockState = await adminRequest(adminPort, 'GET', '/state');

  switch (scenario.kind) {
    case 'noop':
      assertVerifiedNoop({
        label: scenario.name,
        runResult,
        mockState,
        manifest,
        rootPackageVersion,
        expectedPrefixes: computeExpectedPrefixes(manifest, scenario.profile, scenario.tier),
        otlpProtocol: scenario.otlpProtocol ?? 'http',
      });
      return;
    case 'fallback':
      assertFailClosedFallback({
        label: scenario.name,
        runResult,
        mockState,
        expectedReason: scenario.expectedReason,
        expectedExitCode: 42,
        expectedArgSubstrings: scenario.extraArgs ?? [],
        forbiddenSecrets: scenario.forbiddenSecrets ?? [],
      });
      return;
    case 'bypass':
      assertLauncherBypass({
        label: scenario.name,
        runResult,
        mockState,
        expectedExitCode: 42,
      });
      return;
  }
};

const main = async () => {
  const runId = `${Date.now()}-${process.pid}`;
  const workDir = createTempDir('kbn-gate3-parity-');
  const fixturesDir = join(workDir, 'fixtures');
  const networkName = `kbn-migrator-parity-net-${runId}`;
  const mockContainerName = `kbn-migrator-mock-${runId}`;
  const imageTag = BENCH_IMAGE_TAG;

  try {
    process.stdout.write('[Gate 3] Assembling Linux arm64 container image...\n');
    const { manifest, rootPackageVersion } = await assembleAndBuildImage({ workDir, imageTag });
    prepareParityFixtures(fixturesDir, manifest);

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

    const scenarios = buildParityScenarios();
    const failures = [];

    for (const scenario of scenarios) {
      const start = performance.now();
      const err = await (scenario.kind === 'signal'
        ? runSignalScenario({ scenario, imageTag, networkName, fixturesDir, adminPort })
        : runStandardScenario({
            scenario,
            imageTag,
            networkName,
            fixturesDir,
            adminPort,
            manifest,
            rootPackageVersion,
          })
      ).then(
        () => null,
        (caught) => caught
      );
      const elapsed = Math.round(performance.now() - start);
      if (err) {
        failures.push({ name: scenario.name, error: err });
        process.stdout.write(`  FAIL  ${scenario.name} (${elapsed}ms): ${err.message}\n`);
      } else {
        process.stdout.write(`  PASS  ${scenario.name} (${elapsed}ms)\n`);
      }
    }

    const passed = scenarios.length - failures.length;
    process.stdout.write(
      `\n[Gate 3 Summary] ${passed}/${scenarios.length} passed, ${failures.length} failed\n`
    );
    if (failures.length > 0) {
      process.exitCode = 1;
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
