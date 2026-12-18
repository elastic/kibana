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

const BUILDKITE_DIR = Path.resolve(__dirname, '..');
const CACHED_SNAPSHOT = '.es/cache/elasticsearch-9.9.9-SNAPSHOT-linux-x86_64.tar.gz';

const MOCK_BINARIES: Record<string, string> = {
  'buildkite-agent': `
if [[ "$1 $2" == "artifact download" ]]; then
  echo custom > "$4/$3"
fi`,
  jq: 'echo 9.9.9',
  timeout: 'shift; exec "$@"',
};

const runSetupEsSnapshotCache = (env: Record<string, string>) => {
  const workspace = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'kibana-es-cache-'));
  const binDir = Path.join(workspace, 'bin');
  const bakedCacheDir = Path.join(workspace, 'baked', 'cache');
  Fs.mkdirSync(binDir);
  Fs.mkdirSync(bakedCacheDir, { recursive: true });
  Fs.symlinkSync(BUILDKITE_DIR, Path.join(workspace, '.buildkite'));
  Fs.writeFileSync(Path.join(bakedCacheDir, Path.basename(CACHED_SNAPSHOT)), 'default');

  for (const [name, body] of Object.entries(MOCK_BINARIES)) {
    Fs.writeFileSync(Path.join(binDir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  }

  const result = spawnSync('bash', ['.buildkite/scripts/setup_es_snapshot_cache.sh'], {
    cwd: workspace,
    encoding: 'utf-8',
    env: {
      PATH: `${binDir}:${process.env.PATH ?? ''}`,
      ES_CACHE_DIR: Path.join(workspace, 'baked'),
      BUILDKITE_BUILD_ID: 'build-id',
      ...env,
    },
  });
  const cachedSnapshotPath = Path.join(workspace, CACHED_SNAPSHOT);
  const cachedSnapshot = Fs.existsSync(cachedSnapshotPath)
    ? Fs.readFileSync(cachedSnapshotPath, 'utf-8').trim()
    : undefined;

  Fs.rmSync(workspace, { recursive: true, force: true });
  return { ...result, cachedSnapshot };
};

describe('setup_es_snapshot_cache.sh', () => {
  it('keeps the baked snapshot by default', () => {
    const { status, cachedSnapshot } = runSetupEsSnapshotCache({});
    expect(status).toBe(0);
    expect(cachedSnapshot).toBe('default');
  });

  it('replaces the cached snapshot with the custom ES build', () => {
    const { status, cachedSnapshot } = runSetupEsSnapshotCache({
      ES_SNAPSHOT_CUSTOM_BUILD: 'true',
      KBN_ES_SNAPSHOT_USE_CACHED: 'true',
    });
    expect(status).toBe(0);
    expect(cachedSnapshot).toBe('custom');
  });

  it('refuses a custom ES build unless kbn-es prefers cached snapshots', () => {
    const { status, stdout } = runSetupEsSnapshotCache({ ES_SNAPSHOT_CUSTOM_BUILD: 'true' });
    expect(status).toBe(1);
    expect(stdout).toContain('requires KBN_ES_SNAPSHOT_USE_CACHED=true');
  });
});
