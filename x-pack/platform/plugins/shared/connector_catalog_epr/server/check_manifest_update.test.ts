/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CatalogManifestDefinitionEntry,
  CatalogManifestUpdate,
} from '@kbn/actions-plugin/server';
import { checkEprManifestUpdate } from './check_manifest_update';

type Version = CatalogManifestUpdate['incoming'];

const row = (id: string, version: string, hash = 'a'): CatalogManifestDefinitionEntry => ({
  id,
  version,
  path: `definitions/${id}/${version}.yaml`,
  contentHash: `sha256:${hash.repeat(64)}`,
});

const manifest = (
  catalogVersion: string,
  definitions: CatalogManifestDefinitionEntry[]
): Version => ({
  raw: JSON.stringify({ catalogVersion, definitions }),
  parsed: { catalogVersion, definitions, assets: [], hasSkippedEntries: false },
});

describe('checkEprManifestUpdate', () => {
  const v1 = manifest('1.0.0', [row('.a', '1.0')]);

  it('accepts a first catalog', () => {
    expect(() => checkEprManifestUpdate({ stored: undefined, incoming: v1 })).not.toThrow();
  });

  it('accepts the stored catalog again', () => {
    expect(() => checkEprManifestUpdate({ stored: v1, incoming: v1 })).not.toThrow();
  });

  it('accepts a newer catalog that keeps every published definition', () => {
    const incoming = manifest('1.1.0', [row('.a', '1.0'), row('.b', '1.0', 'b')]);

    expect(() => checkEprManifestUpdate({ stored: v1, incoming })).not.toThrow();
  });

  it('rejects an older catalog', () => {
    const stored = manifest('1.1.0', [row('.a', '1.0')]);

    expect(() => checkEprManifestUpdate({ stored, incoming: v1 })).toThrow(
      'The connector catalog version 1.0.0 is older than the stored version 1.1.0'
    );
  });

  it('rejects other content under the stored catalog version', () => {
    const incoming = manifest('1.0.0', [row('.a', '1.0'), row('.b', '1.0')]);

    expect(() => checkEprManifestUpdate({ stored: v1, incoming })).toThrow(
      'The connector catalog version 1.0.0 is already stored with other content'
    );
  });

  it('rejects a catalog that drops a published definition', () => {
    const incoming = manifest('1.1.0', [row('.b', '1.0')]);

    expect(() => checkEprManifestUpdate({ stored: v1, incoming })).toThrow(
      'The connector catalog version 1.1.0 drops published definitions: .a@1.0'
    );
  });

  it('rejects a catalog that changes a published definition', () => {
    const incoming = manifest('1.1.0', [row('.a', '1.0', 'b')]);

    expect(() => checkEprManifestUpdate({ stored: v1, incoming })).toThrow(
      'The connector catalog version 1.1.0 changes published definitions: .a@1.0'
    );
  });

  it('rejects a second version of a connector id, so saved connectors keep their version', () => {
    const incoming = manifest('1.1.0', [row('.a', '1.0'), row('.a', '1.1', 'b')]);

    expect(() => checkEprManifestUpdate({ stored: v1, incoming })).toThrow(
      'The connector catalog lists more than 1 version of .a (1.0, 1.1). Saved connectors would switch versions.'
    );
  });

  it('rejects a catalog that lists an id@version twice', () => {
    const incoming = manifest('1.0.0', [row('.a', '1.0'), row('.a', '1.0', 'b')]);

    expect(() => checkEprManifestUpdate({ stored: undefined, incoming })).toThrow(
      'The connector catalog lists .a@1.0 more than once'
    );
  });

  it('rejects a catalog version that is not semver', () => {
    expect(() =>
      checkEprManifestUpdate({ stored: undefined, incoming: manifest('latest', []) })
    ).toThrow('The connector catalog version "latest" is not a semver version');
  });

  it('refuses an update of a stored catalog whose version is not semver', () => {
    const stored = manifest('2026-11', [row('.a', '1.0')]);

    expect(() => checkEprManifestUpdate({ stored, incoming: v1 })).toThrow(
      'The stored connector catalog version "2026-11" is not a semver version'
    );
  });
});
