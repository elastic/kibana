/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { RunManifest } from './manifest';
import { createRunId, isRunId, readManifest, writeManifest } from './manifest';

const manifest: RunManifest = {
  runId: 'az-perf-20261210-153000',
  createdAt: '2026-12-10T15:30:00.000Z',
  project: {
    kind: 'cloud',
    id: 'abc123',
    name: 'az-perf-20261210-153000',
    region: 'gcp-us-central1',
    kibanaUrl: 'https://az-perf.kb.example.com',
    esUrl: 'https://az-perf.es.example.com',
  },
  llm: { mode: 'mock', connectorId: 'connector-1' },
  workers: ['triage'],
};

describe('createRunId', () => {
  it('builds a lowercase, DNS-safe id from the time', () => {
    expect(createRunId(new Date('2026-12-10T15:30:45.123Z'))).toBe('az-perf-20261210-153045');
  });
});

describe('isRunId', () => {
  it.each(['az-perf-20261210-153000', 'run1', 'a'])('accepts %s', (value) => {
    expect(isRunId(value)).toBe(true);
  });

  it.each(['', '../other', 'Az-Perf', 'run_1', '-run', 'run-', 'a'.repeat(41)])(
    'rejects "%s"',
    (value) => {
      expect(isRunId(value)).toBe(false);
    }
  );
});

describe('writeManifest and readManifest', () => {
  let stateDir: string;

  beforeEach(async () => {
    stateDir = await mkdtemp(join(tmpdir(), 'alertzero-perf-'));
  });

  afterEach(async () => {
    await rm(stateDir, { recursive: true, force: true });
  });

  it('round-trips a manifest', async () => {
    const path = await writeManifest(stateDir, manifest);
    expect(path).toBe(join(stateDir, manifest.runId, 'manifest.json'));
    expect(await readManifest(stateDir, manifest.runId)).toEqual(manifest);
  });

  it('round-trips a manifest for an existing target', async () => {
    const existing: RunManifest = {
      ...manifest,
      project: {
        kind: 'existing',
        kibanaUrl: 'http://localhost:5601',
        esUrl: 'http://localhost:9200',
      },
    };
    await writeManifest(stateDir, existing);
    expect(await readManifest(stateDir, manifest.runId)).toEqual(existing);
  });

  it('refuses to write an invalid manifest', async () => {
    await expect(
      writeManifest(stateDir, { ...manifest, project: { ...manifest.project, esUrl: 'nope' } })
    ).rejects.toThrow();
  });
});
