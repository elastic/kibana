/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'fs';
import Os from 'os';
import Path from 'path';
import { spawnSync } from 'child_process';

const SCRIPT_PATH = Path.resolve(__dirname, './pre_build.sh');
const REPO_ROOT = Path.resolve(__dirname, '../../..');

const writeExecutable = (targetPath: string, contents: string) => {
  Fs.writeFileSync(targetPath, contents, { mode: 0o755 });
  Fs.chmodSync(targetPath, 0o755);
};

const createMockBinaries = (binDir: string) => {
  writeExecutable(
    Path.join(binDir, 'buildkite-agent'),
    `#!/usr/bin/env bash
set -euo pipefail
echo "buildkite-agent $*" >> "$CALLS_FILE"
if [[ "\${MOCK_FAIL_CMD:-}" == "buildkite-agent" ]]; then
  echo "forced buildkite-agent failure" >&2
  exit 1
fi
if [[ "\${MOCK_FAIL_CMD:-}" == "buildkite-agent-meta-data-set" && "\${1:-}" == "meta-data" && "\${2:-}" == "set" ]]; then
  echo "forced metadata set failure" >&2
  exit 1
fi
if [[ "\${1:-}" == "annotate" ]]; then
  cat >/dev/null
fi
exit 0
`
  );

  writeExecutable(
    Path.join(binDir, 'curl'),
    `#!/usr/bin/env bash
set -euo pipefail
echo "curl $*" >> "$CALLS_FILE"
if [[ "\${MOCK_FAIL_CMD:-}" == "curl" ]]; then
  echo "forced curl failure" >&2
  exit 1
fi
echo '{"bucket":"mock-bucket"}'
`
  );

  writeExecutable(
    Path.join(binDir, 'jq'),
    `#!/usr/bin/env bash
set -euo pipefail
echo "jq $*" >> "$CALLS_FILE"
cat >/dev/null || true
if [[ "\${MOCK_FAIL_CMD:-}" == "jq" ]]; then
  echo "forced jq failure" >&2
  exit 1
fi
if [[ "$*" == *".version"* ]]; then
  echo "9.9.9"
  exit 0
fi
if [[ "$*" == *".bucket"* ]]; then
  echo "\${MOCK_BUCKET:-kibana-ci-es-snapshots-daily/9.9.9/archives/20260930-000000_abcdef12}"
  exit 0
fi
exit 0
`
  );

  writeExecutable(
    Path.join(binDir, 'node'),
    `#!/usr/bin/env bash
set -euo pipefail
echo "node $* ES_SNAPSHOT_MANIFEST_DEFAULT=\${ES_SNAPSHOT_MANIFEST_DEFAULT:-}" >> "$CALLS_FILE"
if [[ "\${MOCK_FAIL_CMD:-}" == "node" ]]; then
  echo "forced node failure" >&2
  exit 1
fi
if [[ -n "\${MOCK_FAIL_NODE_SCRIPT:-}" && "$*" == *"\${MOCK_FAIL_NODE_SCRIPT}"* ]]; then
  echo "forced node script failure" >&2
  exit 1
fi
exit 0
`
  );

  // GNU `timeout` is missing on macOS; run the command directly and record the limit.
  writeExecutable(
    Path.join(binDir, 'timeout'),
    `#!/usr/bin/env bash
set -euo pipefail
echo "timeout $1" >> "$CALLS_FILE"
shift
exec "$@"
`
  );

  writeExecutable(
    Path.join(binDir, 'gh'),
    `#!/usr/bin/env bash
set -euo pipefail
echo "gh $*" >> "$CALLS_FILE"
exit 0
`
  );
};

const runPreBuildScript = (overrides: Record<string, string> = {}) => {
  const tempDir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'kibana-pre-build-'));
  const binDir = Path.join(tempDir, 'bin');
  Fs.mkdirSync(binDir, { recursive: true });
  const callsFile = Path.join(tempDir, 'calls.log');
  Fs.writeFileSync(callsFile, '');

  createMockBinaries(binDir);

  const env = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH ?? ''}`,
    CALLS_FILE: callsFile,
    ELASTIC_GITHUB_BUILD_COMMIT_STATUS_ENABLED: 'true',
    // Neutralize ambient vars that CI injects (e.g. ES_SNAPSHOT_MANIFEST) and that alter
    // pre_build.sh's control flow. Without this the manifest-resolution branch is skipped on
    // CI but taken locally, so tests pass locally and fail on CI. Each test sets what it needs
    // via `overrides`, which still win because they are spread last.
    ES_SNAPSHOT_MANIFEST: '',
    BUILDKITE_PULL_REQUEST_BASE_BRANCH: '',
    GITHUB_PR_DRAFT: '',
    GITHUB_PR_LABELS: '',
    KIBANA_BUILD_ID: '',
    KIBANA_REUSABLE_BUILD_JOB_URL: '',
    BUILDKITE_PIPELINE_SLUG: '',
    ON_MERGE_SELECTIVE_MODE: '',
    ...overrides,
  };

  try {
    const result = spawnSync('bash', [SCRIPT_PATH], {
      cwd: REPO_ROOT,
      env,
      encoding: 'utf-8',
    });

    const calls = Fs.readFileSync(callsFile, 'utf-8')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    return {
      ...result,
      calls,
    };
  } finally {
    Fs.rmSync(tempDir, { recursive: true, force: true });
  }
};

const hasCall = (calls: string[], value: string) => calls.some((call) => call.includes(value));

describe('lifecycle pre_build.sh', () => {
  it('succeeds and records expected metadata calls for PR builds', () => {
    const result = runPreBuildScript({
      BUILDKITE_PULL_REQUEST_BASE_BRANCH: 'main',
      GITHUB_PR_DRAFT: 'true',
      GITHUB_PR_LABELS: 'ci:foo,ci:bar',
    });

    expect(result.status).toBe(0);
    expect(result.calls).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/node .*ci_stats_start\.ts/),
        expect.stringContaining(
          'buildkite-agent meta-data set ES_SNAPSHOT_MANIFEST_DEFAULT https://storage.googleapis.com/kibana-ci-es-snapshots-daily/9.9.9/archives/20260930-000000_abcdef12/manifest.json'
        ),
        expect.stringContaining('buildkite-agent meta-data set ingest:is_draft_pr true'),
        expect.stringContaining('buildkite-agent meta-data set ingest:pr_labels ci:foo,ci:bar'),
      ])
    );
  });

  it('does not execute CI Stats network path in this test harness', () => {
    const result = runPreBuildScript();

    expect(result.status).toBe(0);
    // We stub node itself, so ci_stats_start.ts is not executed in tests.
    expect(result.calls.some((call) => /node .*ci_stats_start\.ts/.test(call))).toBe(true);
    // If ci_stats_start.ts had run, it would set ci_stats_build_id via buildkite-agent meta-data.
    expect(hasCall(result.calls, 'buildkite-agent meta-data set ci_stats_build_id')).toBe(false);
  });

  it('annotates when Kibana build reuse env is present', () => {
    const reusableJobUrl = 'https://buildkite.com/example/reused-job';
    const result = runPreBuildScript({
      KIBANA_BUILD_ID: 'build-id-123',
      KIBANA_REUSABLE_BUILD_JOB_URL: reusableJobUrl,
    });

    expect(result.status).toBe(0);
    expect(result.calls).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'buildkite-agent annotate --style default --context kibana-reusable-build'
        ),
      ])
    );
  });

  it('does not set ingest metadata when base branch is empty', () => {
    const result = runPreBuildScript({
      BUILDKITE_PULL_REQUEST_BASE_BRANCH: '',
      GITHUB_PR_DRAFT: 'true',
      GITHUB_PR_LABELS: 'ci:foo',
    });

    expect(result.status).toBe(0);
    expect(hasCall(result.calls, 'buildkite-agent meta-data set ingest:is_draft_pr')).toBe(false);
    expect(hasCall(result.calls, 'buildkite-agent meta-data set ingest:pr_labels')).toBe(false);
  });

  it('does not set ingest:pr_labels when labels are empty', () => {
    const result = runPreBuildScript({
      BUILDKITE_PULL_REQUEST_BASE_BRANCH: 'main',
      GITHUB_PR_DRAFT: 'false',
      GITHUB_PR_LABELS: '',
    });

    expect(result.status).toBe(0);
    expect(hasCall(result.calls, 'buildkite-agent meta-data set ingest:is_draft_pr false')).toBe(
      true
    );
    expect(hasCall(result.calls, 'buildkite-agent meta-data set ingest:pr_labels')).toBe(false);
  });

  it('fails when buildkite metadata write fails', () => {
    const result = runPreBuildScript({
      MOCK_FAIL_CMD: 'buildkite-agent-meta-data-set',
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('forced metadata set failure');
    expect(result.calls).toEqual(
      expect.arrayContaining([expect.stringContaining('buildkite-agent meta-data set')])
    );
  });

  it.each([
    'other-bucket/9.9.9/archives/20260930-000000_abcdef12',
    'kibana-ci-es-snapshots-daily/9.9.8/archives/20260930-000000_abcdef12',
    'kibana-ci-es-snapshots-daily/9.9.9/archives/../../other',
    'null',
  ])('fails on unexpected manifest bucket %s', (bucket) => {
    const result = runPreBuildScript({ MOCK_BUCKET: bucket });

    expect(result.status).not.toBe(0);
    expect(hasCall(result.calls, 'meta-data set ES_SNAPSHOT_MANIFEST_DEFAULT')).toBe(false);
  });

  it('skips the default manifest lookup for custom ES builds', () => {
    const result = runPreBuildScript({ ES_SNAPSHOT_CUSTOM_BUILD: 'true', MOCK_BUCKET: 'null' });

    expect(result.status).toBe(0);
    expect(hasCall(result.calls, 'curl')).toBe(false);
    expect(hasCall(result.calls, 'meta-data set ES_SNAPSHOT_MANIFEST_DEFAULT')).toBe(false);
  });

  it('resolves the on-merge selection with the ES snapshot manifest when enabled', () => {
    const result = runPreBuildScript({
      BUILDKITE_PIPELINE_SLUG: 'kibana-on-merge',
      ON_MERGE_SELECTIVE_MODE: 'shadow',
    });

    expect(result.status).toBe(0);
    expect(result.calls).toEqual(
      expect.arrayContaining([
        'timeout 3m',
        expect.stringMatching(
          /node .*resolve_on_merge_selection\.ts ES_SNAPSHOT_MANIFEST_DEFAULT=https:\/\/storage\.googleapis\.com\/kibana-ci-es-snapshots-daily\/9\.9\.9\/archives\/20260930-000000_abcdef12\/manifest\.json/
        ),
      ])
    );
  });

  it.each([
    [
      'other pipelines',
      { BUILDKITE_PIPELINE_SLUG: 'kibana-pull-request', ON_MERGE_SELECTIVE_MODE: 'shadow' },
    ],
    ['mode off', { BUILDKITE_PIPELINE_SLUG: 'kibana-on-merge', ON_MERGE_SELECTIVE_MODE: 'off' }],
    ['mode unset', { BUILDKITE_PIPELINE_SLUG: 'kibana-on-merge' }],
    [
      'invalid mode',
      { BUILDKITE_PIPELINE_SLUG: 'kibana-on-merge', ON_MERGE_SELECTIVE_MODE: 'Shadow' },
    ],
  ])('does not resolve the on-merge selection for %s', (_, overrides) => {
    const result = runPreBuildScript(overrides);

    expect(result.status).toBe(0);
    expect(hasCall(result.calls, 'resolve_on_merge_selection.ts')).toBe(false);
  });

  it('does not fail when on-merge selection resolution fails', () => {
    const result = runPreBuildScript({
      BUILDKITE_PIPELINE_SLUG: 'kibana-on-merge',
      ON_MERGE_SELECTIVE_MODE: 'shadow',
      MOCK_FAIL_NODE_SCRIPT: 'resolve_on_merge_selection.ts',
    });

    expect(result.status).toBe(0);
    expect(result.stderr).toContain('Failed to resolve on-merge selection');
  });

  it('fails when manifest resolution command fails', () => {
    const result = runPreBuildScript({
      MOCK_FAIL_CMD: 'curl',
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('forced curl failure');
    expect(result.calls).toEqual(expect.arrayContaining([expect.stringContaining('curl -s')]));
  });
});
