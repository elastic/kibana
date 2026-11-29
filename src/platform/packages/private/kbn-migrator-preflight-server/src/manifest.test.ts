/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { loadManifestFromFile, validateMigratorManifest } from './manifest';
import { createTestManifest } from './test_helpers';

describe('manifest validation and loading', () => {
  const tempDirs: string[] = [];

  const createTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'kbn-preflight-manifest-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    tempDirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  });

  it('accepts a valid schemaVersion 1 manifest', () => {
    const manifest = createTestManifest();
    const result = validateMigratorManifest(manifest);
    expect(result).toEqual({ ok: true, manifest });
  });

  it('fails closed on missing manifest path or unreadable file', () => {
    expect(loadManifestFromFile(undefined)).toMatchObject({
      ok: false,
      reason: 'missing_manifest',
    });
    expect(loadManifestFromFile('/nonexistent/migrator_manifest.json')).toMatchObject({
      ok: false,
      reason: 'missing_manifest',
    });
  });

  it('fails closed on corrupt JSON manifest file', () => {
    const dir = createTempDir();
    const manifestPath = join(dir, 'manifest.json');
    writeFileSync(manifestPath, '{ not valid json', 'utf8');

    expect(loadManifestFromFile(manifestPath)).toMatchObject({
      ok: false,
      reason: 'invalid_manifest',
    });
  });

  it('loads a valid manifest from disk', () => {
    const dir = createTempDir();
    const manifestPath = join(dir, 'manifest.json');
    const manifest = createTestManifest();
    writeFileSync(manifestPath, JSON.stringify(manifest), 'utf8');

    expect(loadManifestFromFile(manifestPath)).toEqual({ ok: true, manifest });
  });

  it.each([
    ['non-object root', null, 'invalid_manifest', 'JSON object'],
    [
      'unsupported schemaVersion',
      { ...createTestManifest(), schemaVersion: 2 },
      'unsupported_manifest_schema_version',
      'schemaVersion',
    ],
    [
      'empty kibanaVersion',
      { ...createTestManifest(), kibanaVersion: '' },
      'invalid_manifest',
      'kibanaVersion',
    ],
    [
      'missing baseRootMappings.properties',
      { ...createTestManifest(), baseRootMappings: {} },
      'invalid_manifest',
      'baseRootMappings',
    ],
    [
      'non-string removedTypes',
      { ...createTestManifest(), removedTypes: [123] },
      'invalid_manifest',
      'removedTypes',
    ],
    [
      'non-string wipTypes',
      { ...createTestManifest(), wipTypes: [null] },
      'invalid_manifest',
      'wipTypes',
    ],
    [
      'invalid conditional predicate',
      {
        ...createTestManifest(),
        conditionalPredicates: [{ path: 'a', match: 'unknown', value: true }],
      },
      'invalid_manifest',
      'conditionalPredicates',
    ],
    [
      'invalid appliedEnablementAliases',
      {
        ...createTestManifest(),
        appliedEnablementAliases: [{ fromNamespace: '', toNamespace: 'b' }],
      },
      'invalid_manifest',
      'appliedEnablementAliases',
    ],
    [
      'invalid deprecatedEnablementAliases',
      {
        ...createTestManifest(),
        deprecatedEnablementAliases: [{ kind: 'custom', path: 'x', match: 'bogus' }],
      },
      'invalid_manifest',
      'deprecatedEnablementAliases',
    ],
    [
      'invalid plugin entry',
      { ...createTestManifest(), plugins: { bad: { configPath: 42 } } },
      'invalid_manifest',
      'plugins',
    ],
    [
      'negative latestModelVersion',
      {
        ...createTestManifest(),
        indices: { '.kibana': [{ name: 'a', latestModelVersion: -1, pluginId: 'core' }] },
      },
      'invalid_manifest',
      'indices',
    ],
  ])('fails closed when manifest has %s', (_label, candidate, expectedReason, detailMatch) => {
    const result = validateMigratorManifest(candidate);
    expect(result).toMatchObject({
      ok: false,
      reason: expectedReason,
    });
    if (!result.ok) {
      expect(result.detail).toContain(detailMatch);
    }
  });
});
