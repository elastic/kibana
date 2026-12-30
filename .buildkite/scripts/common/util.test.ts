/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Crypto from 'crypto';
import Fs from 'fs';
import Os from 'os';
import Path from 'path';
import { spawnSync } from 'child_process';

const UTIL_PATH = Path.resolve(__dirname, './util.sh');
const REPLICATE_STEP = Path.resolve(__dirname, '../steps/replicate_build_artifact.sh');
const BUILD_ID = 'current-build';
const BUCKET = 'kibana-ci-artifacts-us-central1';

const writeExecutable = (targetPath: string, contents: string) => {
  Fs.writeFileSync(targetPath, contents, { mode: 0o755 });
};

const createMockBinaries = (binDir: string) => {
  writeExecutable(
    Path.join(binDir, 'buildkite-agent'),
    `#!/usr/bin/env bash
set -euo pipefail
echo "buildkite-agent $*" >> "$CALLS_FILE"
case "$1 $2" in
  "meta-data set") echo "$3=$4" >> "$META_FILE" ;;
  "meta-data get") grep -F "$3=" "$META_FILE" | tail -n 1 | cut -d= -f2- || true ;;
  "artifact shasum") echo "\${MOCK_SHASUM:-}" ;;
esac
`
  );

  writeExecutable(
    Path.join(binDir, 'gcloud'),
    `#!/usr/bin/env bash
set -euo pipefail
echo "gcloud $*" >> "$CALLS_FILE"
if [[ "$1 $2 \${3:-}" == "config set auth/access_token_file" ]]; then
  echo "$4" > "$CLOUDSDK_CONFIG/access_token_file"
elif [[ "$1 $2 \${3:-}" == "config unset auth/access_token_file" ]]; then
  rm -f "$CLOUDSDK_CONFIG/access_token_file"
elif [[ "$1 $2" == "auth print-access-token" ]]; then
  echo "mock-token"
elif [[ "$1 $2 \${3:-}" == "storage objects describe" ]]; then
  [[ -f "\${4/gs:\\/\\//$FAKE_GCS/}" ]]
elif [[ "$1 $2" == "storage cp" ]]; then
  echo "gcloud-auth token=$(cat "$(cat "$CLOUDSDK_CONFIG/access_token_file")")" >> "$CALLS_FILE"
  src="\${@: -2:1}"
  src="\${src/gs:\\/\\//$FAKE_GCS/}"
  dest="\${@: -1}"
  dest="\${dest/gs:\\/\\//$FAKE_GCS/}"
  if [[ "$*" == *"--if-generation-match=0"* && -f "$dest" ]]; then
    echo "precondition failed" >&2
    exit 1
  fi
  mkdir -p "$(dirname "$dest")"
  cp "$src" "$dest"
fi
`
  );

  writeExecutable(
    Path.join(binDir, 'timeout'),
    `#!/usr/bin/env bash
shift
exec "$@"
`
  );
};

const setupSandbox = () => {
  const root = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'kibana-buildkite-util-'));
  const dirs = {
    root,
    bin: Path.join(root, 'bin'),
    gcs: Path.join(root, 'gcs'),
    checkout: Path.join(root, 'checkout'),
    gcloudConfig: Path.join(root, 'gcloud-config'),
    wifCredentials: Path.join(root, 'wif-credentials'),
  };
  Object.values(dirs).forEach((dir) => Fs.mkdirSync(dir, { recursive: true }));
  Fs.writeFileSync(Path.join(dirs.gcloudConfig, 'config'), '');
  createMockBinaries(dirs.bin);

  const callsFile = Path.join(root, 'calls.log');
  const metaFile = Path.join(root, 'meta-data');
  Fs.writeFileSync(callsFile, '');
  Fs.writeFileSync(metaFile, '');

  const run = (script: string, env: Record<string, string> = {}) => {
    const result = spawnSync(
      'bash',
      ['-c', `set -euo pipefail; source "${UTIL_PATH}"; ${script}`],
      {
        cwd: dirs.checkout,
        encoding: 'utf-8',
        timeout: 30000,
        env: {
          ...process.env,
          PATH: `${dirs.bin}:${process.env.PATH ?? ''}`,
          CALLS_FILE: callsFile,
          META_FILE: metaFile,
          FAKE_GCS: dirs.gcs,
          CLOUDSDK_CONFIG: dirs.gcloudConfig,
          KIBANA_WIF_CREDENTIALS_DIR: dirs.wifCredentials,
          GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES: '1',
          BUILDKITE_AGENT_GCP_REGION: 'us-central1',
          BUILDKITE_BUILD_ID: BUILD_ID,
          BUILDKITE_RETRY_COUNT: '0',
          ...env,
        },
      }
    );
    const calls = Fs.readFileSync(callsFile, 'utf-8').split('\n').filter(Boolean);
    return { ...result, calls };
  };

  const gcsObjectPath = (buildId: string, checksum: string, name: string) =>
    Path.join(dirs.gcs, BUCKET, 'tmp/builds', buildId, checksum, name);

  const putGcsObject = (buildId: string, checksum: string, name: string, contents: string) => {
    const target = gcsObjectPath(buildId, checksum, name);
    Fs.mkdirSync(Path.dirname(target), { recursive: true });
    Fs.writeFileSync(target, contents);
  };

  const cleanup = () => Fs.rmSync(root, { recursive: true, force: true });

  return { dirs, run, gcsObjectPath, putGcsObject, cleanup };
};

const sha256 = (contents: string) => Crypto.createHash('sha256').update(contents).digest('hex');

describe('tmp artifact helpers', () => {
  let sandbox: ReturnType<typeof setupSandbox>;

  beforeEach(() => {
    sandbox = setupSandbox();
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  it('records a checksum on upload that a download from the same build accepts', () => {
    const { dirs, run } = sandbox;
    Fs.writeFileSync(Path.join(dirs.root, 'run_order.json'), '{"groups":[]}');

    const upload = run(
      `upload_tmp_artifact "${dirs.root}/run_order.json" run_order.json "${BUILD_ID}"`
    );
    expect(upload.status).toBe(0);
    expect(upload.calls).toContain(
      `buildkite-agent meta-data set tmp-artifact-sha256:run_order.json ${sha256('{"groups":[]}')}`
    );

    const download = run(`download_tmp_artifact run_order.json . "${BUILD_ID}"`);
    expect(download.status).toBe(0);
    expect(Fs.readFileSync(Path.join(dirs.checkout, 'run_order.json'), 'utf-8')).toBe(
      '{"groups":[]}'
    );
    expect(download.calls.some((call) => call.includes('artifact download'))).toBe(false);
  });

  it('mints one access token per job and shares it across regional uploads and downloads', () => {
    const { dirs, run } = sandbox;
    const mints = (calls: string[]) =>
      calls.filter((call) => call.startsWith('gcloud auth print-access-token'));
    Fs.writeFileSync(Path.join(dirs.root, 'a.json'), '{}');

    const upload = run(`upload_tmp_artifact "${dirs.root}/a.json" a.json "${BUILD_ID}"`);
    expect(upload.status).toBe(0);
    expect(mints(upload.calls)).toHaveLength(1);
    const cpAuth = upload.calls.filter((call) => call.startsWith('gcloud-auth'));
    expect(cpAuth).toHaveLength(7);
    expect(new Set(cpAuth)).toEqual(new Set(['gcloud-auth token=mock-token']));

    const download = run(`download_tmp_artifact a.json . "${BUILD_ID}"`);
    const downloadCalls = download.calls.slice(upload.calls.length);
    expect(download.status).toBe(0);
    expect(mints(downloadCalls)).toHaveLength(0);
    expect(downloadCalls).toContain('gcloud-auth token=mock-token');
  });

  it('discards a GCS object whose checksum does not match and falls back to buildkite', () => {
    const { dirs, run, putGcsObject } = sandbox;
    Fs.writeFileSync(
      Path.join(dirs.root, 'meta-data'),
      `tmp-artifact-sha256:a.json=${sha256('expected')}\n`
    );
    putGcsObject(BUILD_ID, sha256('expected'), 'a.json', 'different');

    const result = run(`download_tmp_artifact a.json . "${BUILD_ID}"`);

    expect(result.status).toBe(0);
    expect(result.stderr).toContain('Checksum mismatch for a.json');
    expect(Fs.existsSync(Path.join(dirs.checkout, 'a.json'))).toBe(false);
    expect(result.calls).toContain(
      `buildkite-agent artifact download a.json . --build ${BUILD_ID}`
    );
  });

  it('fails without fallback when the checksum does not match', () => {
    const { dirs, run, putGcsObject } = sandbox;
    Fs.writeFileSync(
      Path.join(dirs.root, 'meta-data'),
      `tmp-artifact-sha256:a.json=${sha256('expected')}\n`
    );
    putGcsObject(BUILD_ID, sha256('expected'), 'a.json', 'different');

    const result = run(`download_tmp_artifact a.json . "${BUILD_ID}" false`);

    expect(result.status).not.toBe(0);
    expect(Fs.existsSync(Path.join(dirs.checkout, 'a.json'))).toBe(false);
  });

  it('skips GCS when the build recorded no checksum', () => {
    const { run, putGcsObject } = sandbox;
    putGcsObject(BUILD_ID, sha256('anything'), 'optional.tar.zst', 'anything');

    const result = run(`download_tmp_artifact optional.tar.zst . "${BUILD_ID}" false`);

    expect(result.status).not.toBe(0);
    expect(result.calls.some((call) => call.startsWith('gcloud storage cp'))).toBe(false);
  });

  it('verifies artifacts of other builds against the buildkite artifact checksum', () => {
    const { dirs, run, putGcsObject } = sandbox;
    putGcsObject('other-build', sha256('distributable'), 'kibana-default.tar.zst', 'distributable');

    const result = run(`download_tmp_artifact kibana-default.tar.zst . other-build`, {
      MOCK_SHASUM: sha256('distributable'),
    });

    expect(result.status).toBe(0);
    expect(result.calls).toContain(
      'buildkite-agent artifact shasum --sha256 --build other-build kibana-default.tar.zst'
    );
    expect(Fs.readFileSync(Path.join(dirs.checkout, 'kibana-default.tar.zst'), 'utf-8')).toBe(
      'distributable'
    );
  });

  it('uploads to a checksum-addressed path and never overwrites an existing object', () => {
    const { dirs, run, gcsObjectPath } = sandbox;
    const localPath = Path.join(dirs.root, 'run_order.json');
    Fs.writeFileSync(localPath, 'v1');
    const uploadCommand = `upload_tmp_artifact "${localPath}" run_order.json "${BUILD_ID}"`;

    const first = run(uploadCommand);
    const uploads = first.calls.filter((call) => call.startsWith('gcloud storage cp'));
    expect(uploads).toHaveLength(7);
    expect(uploads).toContain(
      `gcloud storage cp --if-generation-match=0 ${localPath} gs://${BUCKET}/tmp/builds/${BUILD_ID}/${sha256(
        'v1'
      )}/run_order.json`
    );

    const retry = run(uploadCommand);
    expect(retry.status).toBe(0);
    expect(retry.calls.filter((call) => call.startsWith('gcloud storage cp'))).toHaveLength(7);
    expect(Fs.readFileSync(gcsObjectPath(BUILD_ID, sha256('v1'), 'run_order.json'), 'utf-8')).toBe(
      'v1'
    );
  });

  it('downloads the latest upload when a retried producer uploads different content', () => {
    const { dirs, run, gcsObjectPath } = sandbox;
    const localPath = Path.join(dirs.root, 'run_order.json');
    const uploadCommand = `upload_tmp_artifact "${localPath}" run_order.json "${BUILD_ID}"`;
    Fs.writeFileSync(localPath, 'v1');
    run(uploadCommand);
    Fs.writeFileSync(localPath, 'v2');
    run(uploadCommand);

    const download = run(`download_tmp_artifact run_order.json . "${BUILD_ID}"`);

    expect(download.status).toBe(0);
    expect(Fs.readFileSync(Path.join(dirs.checkout, 'run_order.json'), 'utf-8')).toBe('v2');
    expect(Fs.existsSync(gcsObjectPath(BUILD_ID, sha256('v1'), 'run_order.json'))).toBe(true);
    expect(download.calls.some((call) => call.includes('artifact download'))).toBe(false);
  });

  it('hands off the completed local upload to a worker in a different region', () => {
    const { dirs, run } = sandbox;
    const localPath = Path.join(dirs.root, 'kibana-default.tar.zst');
    Fs.writeFileSync(localPath, 'archive');
    run(
      'buildkite-agent meta-data set build-artifact-replication-deadline "$(( $(date +%s) + 600 ))"'
    );
    const upload = run(`upload_tmp_artifact "${localPath}" kibana-default.tar.zst "${BUILD_ID}"`, {
      GCS_ASYNC_BUILD_REPLICATION: 'true',
    });
    expect(upload.status).toBe(0);
    const source = `gs://${BUCKET}/tmp/builds/${BUILD_ID}/${sha256('archive')}/kibana-default.tar.zst`;
    const copy = `gcloud storage cp --if-generation-match=0 ${localPath} ${source}`;
    expect(upload.calls.filter((call) => call.startsWith('gcloud storage cp'))).toEqual([copy]);
    expect(
      upload.calls.indexOf('buildkite-agent meta-data set build-artifact-region us-central1')
    ).toBeGreaterThan(upload.calls.indexOf(copy));

    const worker = run(`"${REPLICATE_STEP}"`, { BUILDKITE_AGENT_GCP_REGION: 'us-west1' });
    expect(worker.status).toBe(0);
    const calls = worker.calls.slice(upload.calls.length);
    expect(calls.some((call) => call.startsWith(`gcloud storage cp ${source} `))).toBe(true);
    expect(
      calls.filter((call) => call.startsWith('gcloud storage cp --if-generation-match=0'))
    ).toHaveLength(6);
    expect(calls.some((call) => call.includes('artifact download'))).toBe(false);
    expect(calls.some((call) => call.includes('meta-data set tmp-artifact-sha256'))).toBe(false);
    const download = run(`download_tmp_artifact kibana-default.tar.zst . "${BUILD_ID}" false`, {
      BUILDKITE_AGENT_GCP_REGION: 'us-west1',
    });
    expect(download.status).toBe(0);
  });

  it.each([
    { reason: 'the worker is not ready', deadline: '', retry: '0' },
    { reason: 'the worker timed out', deadline: '1', retry: '0' },
    { reason: 'the build was retried', deadline: '4102444800', retry: '1' },
  ])('uploads to all regions inline if $reason', ({ deadline, retry }) => {
    const { dirs, run } = sandbox;
    const localPath = Path.join(dirs.root, 'kibana-default.tar.zst');
    Fs.writeFileSync(localPath, 'archive');
    if (deadline) {
      run(`buildkite-agent meta-data set build-artifact-replication-deadline ${deadline}`);
    }
    const upload = run(`upload_tmp_artifact "${localPath}" kibana-default.tar.zst "${BUILD_ID}"`, {
      GCS_ASYNC_BUILD_REPLICATION: 'true',
      BUILDKITE_RETRY_COUNT: retry,
    });
    expect(upload.status).toBe(0);
    expect(upload.calls.filter((call) => call.startsWith('gcloud storage cp'))).toHaveLength(7);
    expect(upload.calls).toContain('buildkite-agent meta-data set build-artifact-region skip');
  });

  it('stops the waiting worker when the build fails before upload', () => {
    const { dirs, run } = sandbox;
    const scripts = Path.join(dirs.checkout, '.buildkite/scripts');
    Fs.mkdirSync(scripts, { recursive: true });
    writeExecutable(Path.join(scripts, 'bootstrap.sh'), '#!/usr/bin/env bash\nexit 42\n');
    const build = run(`"${Path.resolve(__dirname, '../steps/build_kibana.sh')}"`, {
      GCS_ASYNC_BUILD_REPLICATION: 'true',
    });
    expect(build.status).toBe(42);
    expect(build.calls).toContain('buildkite-agent meta-data set build-artifact-region failed');
    const worker = run(`"${REPLICATE_STEP}"`);
    expect(worker.status).toBe(0);
    expect(worker.calls.some((call) => call.startsWith('gcloud storage cp'))).toBe(false);
  });

  it('ignores recorded checksums that are not sha256 digests', () => {
    const { dirs, run } = sandbox;
    Fs.writeFileSync(Path.join(dirs.root, 'meta-data'), 'tmp-artifact-sha256:a.json=../other\n');

    const result = run(`download_tmp_artifact a.json . "${BUILD_ID}" false`);

    expect(result.status).not.toBe(0);
    expect(result.calls.some((call) => call.startsWith('gcloud storage cp'))).toBe(false);
  });
});

describe('set_git_merge_base', () => {
  let sandbox: ReturnType<typeof setupSandbox>;

  beforeEach(() => {
    sandbox = setupSandbox();
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  const printBase =
    'set_git_merge_base; echo "$GITHUB_PR_MERGE_BASE $GITHUB_PR_MERGE_BASE_TIMESTAMP"';

  it('caches the merge base committer date for later jobs', () => {
    const { run } = sandbox;
    const first = run(`
      unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
      git init -q
      git config commit.gpgSign false
      git config user.name CI
      git config user.email ci@example.com
      git remote add origin .
      GIT_COMMITTER_DATE=2026-04-15T10:30:00+02:00 git commit -qm base --allow-empty
      git branch target
      git commit -qm head --allow-empty
      GITHUB_PR_TARGET_BRANCH=target
      ${printBase}
    `);
    expect(first.status).toBe(0);
    expect(first.stdout.trim()).toMatch(/^[a-f0-9]+ 2026-04-15T10:30:00\+02:00$/);

    const next = run(`git() { return 1; }; ${printBase}`);
    expect(next.status).toBe(0);
    expect(next.stdout).toBe(first.stdout);
  });

  it('uses the committer date from the same GitHub comparison when local history is missing', () => {
    const result = sandbox.run(`
      git() { return 1; }
      curl() { echo '{"merge_base_commit":{"sha":"abc","commit":{"committer":{"date":"2026-04-15T08:30:00Z"}}}}'; }
      GITHUB_PR_BASE_OWNER=elastic
      GITHUB_PR_BASE_REPO=kibana
      GITHUB_PR_HEAD_SHA=def
      GITHUB_PR_TARGET_BRANCH=main
      ${printBase}
    `);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('abc 2026-04-15T08:30:00Z');
  });

  it('still exports a cached SHA when the timestamp is unavailable', () => {
    const result = sandbox.run(`buildkite-agent meta-data set merge-base abc; ${printBase}`);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe('abc');
  });
});
