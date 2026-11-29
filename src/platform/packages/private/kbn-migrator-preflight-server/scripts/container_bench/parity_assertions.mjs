/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import assert from 'assert';
import { MOCK_CLUSTER_UUID, MOCK_FULL_KIBANA_PREFIX } from './docker_utils.mjs';

export const parseStdoutMarkers = (stdout) => {
  const lines = stdout.split('\n').filter((line) => line.trim().length > 0);
  const ecsLogs = [];
  const mockKibanaInvocations = [];

  lines.forEach((line) => {
    if (line.startsWith(MOCK_FULL_KIBANA_PREFIX)) {
      mockKibanaInvocations.push(JSON.parse(line.slice(MOCK_FULL_KIBANA_PREFIX.length)));
      return;
    }
    if (line.startsWith('{')) {
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === 'object' && parsed.ecs && parsed.service) {
          ecsLogs.push(parsed);
        }
      } catch {
        // Ignore non-JSON stdout lines.
      }
    }
  });

  return { ecsLogs, mockKibanaInvocations };
};

const extractOtlpAttributeMap = (attrArray) =>
  Object.fromEntries(
    (attrArray ?? []).map(({ key, value }) => {
      const unwrapped =
        value?.stringValue ?? value?.boolValue ?? value?.intValue ?? value?.doubleValue ?? value;
      return [key, unwrapped];
    })
  );

export const assertGetOnlyEsTraffic = (mockState, label) => {
  assert.strictEqual(
    mockState.nonGetCount,
    0,
    `${label}: expected strictly GET-only ES requests, got nonGetCount=${mockState.nonGetCount}`
  );
};

export const assertVerifiedNoop = ({
  label,
  runResult,
  mockState,
  manifest,
  rootPackageVersion,
  expectedPrefixes,
  otlpProtocol = 'http',
}) => {
  assert.strictEqual(
    runResult.exitCode,
    0,
    `${label}: expected exit 0, got ${runResult.exitCode}\nstdout: ${runResult.stdout}\nstderr: ${runResult.stderr}`
  );
  assertGetOnlyEsTraffic(mockState, label);
  assert.ok(
    mockState.esRequests.some((req) => req.method === 'GET' && req.url === '/'),
    `${label}: expected GET / cluster info request`
  );

  const { ecsLogs, mockKibanaInvocations } = parseStdoutMarkers(runResult.stdout);
  assert.strictEqual(
    mockKibanaInvocations.length,
    0,
    `${label}: mock full Kibana must NOT be invoked on verified noop`
  );

  const expectedShaShort = manifest.commitSha.slice(0, 12);
  const completionLog = ecsLogs.find(
    (entry) =>
      entry.log?.logger === 'savedobjects-service' &&
      /^Completed all migrations in \d+ms$/.test(entry.message ?? '')
  );
  assert.ok(
    completionLog,
    `${label}: missing ECS "Completed all migrations in Xms" log\nstdout: ${runResult.stdout}`
  );
  assert.strictEqual(completionLog.service?.id, MOCK_CLUSTER_UUID, `${label}: service.id mismatch`);
  assert.strictEqual(
    completionLog.service?.version,
    expectedShaShort,
    `${label}: service.version mismatch`
  );
  assert.deepStrictEqual(
    completionLog.service?.node?.roles,
    ['migrator'],
    `${label}: service.node.roles mismatch`
  );
  assert.strictEqual(
    completionLog.kibana?.migrator?.execution_path,
    'fast_path',
    `${label}: execution_path must be fast_path`
  );

  assert.ok(
    mockState.otlpRequests.length >= 1,
    `${label}: expected OTLP metric export on verified noop`
  );
  const otlpReq = mockState.otlpRequests[0];

  if (otlpProtocol === 'proto') {
    assert.ok(
      otlpReq.contentType.includes('application/x-protobuf'),
      `${label}: expected application/x-protobuf, got ${otlpReq.contentType}`
    );
    assert.ok(otlpReq.byteLength > 20, `${label}: expected non-empty protobuf payload`);
    return;
  }

  assert.ok(
    otlpReq.contentType.includes('application/json'),
    `${label}: expected application/json OTLP request`
  );
  const resourceMetrics = otlpReq.json?.resourceMetrics?.[0];
  assert.ok(resourceMetrics, `${label}: missing resourceMetrics in OTLP payload`);

  const resourceAttrs = extractOtlpAttributeMap(resourceMetrics.resource?.attributes);
  assert.strictEqual(resourceAttrs['telemetry.sdk.language'], 'nodejs', `${label}: sdk language`);
  assert.strictEqual(resourceAttrs['service.name'], 'kibana-migrator', `${label}: service.name`);
  assert.strictEqual(
    resourceAttrs['service.version'],
    rootPackageVersion,
    `${label}: OTLP service.version`
  );
  assert.strictEqual(resourceAttrs.git_rev, manifest.commitSha, `${label}: git_rev`);
  assert.strictEqual(
    resourceAttrs['labels.git_rev'],
    manifest.commitSha,
    `${label}: labels.git_rev`
  );
  assert.strictEqual(
    resourceAttrs['labels.project_id'],
    'test-project-123',
    `${label}: labels.project_id`
  );
  assert.ok(
    typeof resourceAttrs['process.args_count'] === 'number' &&
      resourceAttrs['process.args_count'] > 0,
    `${label}: process.args_count must be positive number`
  );
  assert.strictEqual(
    Object.hasOwn(resourceAttrs, 'process.command_args'),
    false,
    `${label}: process.command_args must NOT be emitted`
  );

  const scopeMetrics = resourceMetrics.scopeMetrics?.[0];
  assert.strictEqual(scopeMetrics?.scope?.name, 'kibana.saved_objects.migrations');
  const metric = scopeMetrics?.metrics?.[0];
  assert.strictEqual(metric?.name, 'kibana.saved_objects.migrations.time');
  assert.strictEqual(metric?.unit, 'ms');

  const exportedPrefixes = (metric?.histogram?.dataPoints ?? [])
    .map((dp) => extractOtlpAttributeMap(dp.attributes)['kibana.saved_objects.migrations.migrator'])
    .sort();
  assert.deepStrictEqual(
    exportedPrefixes,
    [...expectedPrefixes].sort(),
    `${label}: exported OTLP prefixes mismatch`
  );
};

export const assertFailClosedFallback = ({
  label,
  runResult,
  mockState,
  expectedReason,
  expectedExitCode = 42,
  expectedArgSubstrings = [],
  forbiddenSecrets = [],
}) => {
  assert.strictEqual(
    runResult.exitCode,
    expectedExitCode,
    `${label}: expected preserved mock full Kibana exit ${expectedExitCode}, got ${runResult.exitCode}\nstdout: ${runResult.stdout}\nstderr: ${runResult.stderr}`
  );
  assertGetOnlyEsTraffic(mockState, label);
  assert.strictEqual(
    mockState.otlpRequests.length,
    0,
    `${label}: fallback must emit ZERO OTLP metric points`
  );

  const { ecsLogs, mockKibanaInvocations } = parseStdoutMarkers(runResult.stdout);
  assert.strictEqual(
    mockKibanaInvocations.length,
    1,
    `${label}: mock full Kibana must be invoked exactly once on fallback\nstdout: ${runResult.stdout}`
  );

  const fallbackLog = ecsLogs.find(
    (entry) => entry.kibana?.migrator?.execution_path === 'fallback'
  );
  assert.ok(
    fallbackLog,
    `${label}: missing structured ECS fallback log\nstdout: ${runResult.stdout}`
  );
  if (expectedReason) {
    assert.strictEqual(
      fallbackLog.kibana?.migrator?.fallback_reason,
      expectedReason,
      `${label}: unexpected fallback_reason (message: ${fallbackLog.message})`
    );
  }

  const invokedArgs = mockKibanaInvocations[0].argv ?? [];
  expectedArgSubstrings.forEach((expectedSub) => {
    assert.ok(
      invokedArgs.some((arg) => arg.includes(expectedSub)),
      `${label}: expected full Kibana argv ${JSON.stringify(
        invokedArgs
      )} to contain "${expectedSub}"`
    );
  });

  const combinedOutput = `${runResult.stdout}\n${runResult.stderr}`;
  forbiddenSecrets.forEach((secret) => {
    assert.strictEqual(
      combinedOutput.includes(secret),
      false,
      `${label}: secret "${secret}" leaked in output!`
    );
  });
  if (forbiddenSecrets.length > 0) {
    assert.ok(
      combinedOutput.includes('[REDACTED]'),
      `${label}: expected [REDACTED] marker in fallback log`
    );
  }
};

export const assertLauncherBypass = ({ label, runResult, mockState, expectedExitCode = 42 }) => {
  assert.strictEqual(
    runResult.exitCode,
    expectedExitCode,
    `${label}: expected bypass exit ${expectedExitCode}, got ${runResult.exitCode}\nstdout: ${runResult.stdout}\nstderr: ${runResult.stderr}`
  );
  assert.strictEqual(mockState.esRequests.length, 0, `${label}: bypass must not contact ES`);
  assert.strictEqual(mockState.otlpRequests.length, 0, `${label}: bypass must not emit OTLP`);
  const { ecsLogs, mockKibanaInvocations } = parseStdoutMarkers(runResult.stdout);
  assert.strictEqual(ecsLogs.length, 0, `${label}: bypass must not run preflight logger`);
  assert.strictEqual(
    mockKibanaInvocations.length,
    1,
    `${label}: bypass must exec mock full Kibana`
  );
};
