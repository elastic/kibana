/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  addModelVersionsIntroduced,
  countIndexedDocuments,
  createMigrationRunStats,
  getMigrationOutcome,
  getModelVersionsIntroduced,
} from './migration_run_stats';

describe('getMigrationOutcome', () => {
  it('returns `noop` when the migrator did nothing', () => {
    expect(getMigrationOutcome(createMigrationRunStats())).toBe('noop');
  });

  it('returns `mappings_updated` when only the mappings were updated', () => {
    expect(getMigrationOutcome({ ...createMigrationRunStats(), mappingsUpdated: true })).toBe(
      'mappings_updated'
    );
  });

  it('returns `documents_migrated` when documents were migrated', () => {
    expect(
      getMigrationOutcome({
        ...createMigrationRunStats(),
        mappingsUpdated: true,
        documentsMigrated: 3,
      })
    ).toBe('documents_migrated');
  });

  it('returns `index_created` when the index was created', () => {
    expect(
      getMigrationOutcome({
        ...createMigrationRunStats(),
        indexCreated: true,
        mappingsUpdated: true,
      })
    ).toBe('index_created');
  });
});

describe('countIndexedDocuments', () => {
  it('counts the index operations, ignoring delete operations', () => {
    expect(
      countIndexedDocuments([
        [{ index: { _id: '1' } }, { type: 'foo' }],
        [{ index: { _id: '2' } }, { type: 'foo' }],
        { delete: { _id: '3' } },
      ])
    ).toBe(2);
  });

  it('returns 0 for an undefined batch', () => {
    expect(countIndexedDocuments(undefined)).toBe(0);
  });
});

describe('addModelVersionsIntroduced', () => {
  it('sums the model version increments across types', () => {
    const stats = createMigrationRunStats();
    addModelVersionsIntroduced({
      stats,
      previousMeta: {
        mappingVersions: { dashboard: '10.2.0', alert: '10.1.0', tag: '10.1.0' },
      },
      source: 'mappingVersions',
      targetVersions: { dashboard: '10.5.0', alert: '10.2.0', tag: '10.1.0' },
    });

    expect(stats.modelVersionsPerType).toEqual({ dashboard: 3, alert: 1 });
    expect(getModelVersionsIntroduced(stats)).toBe(4);
  });

  it('counts types missing from the index from the initial model version', () => {
    const stats = createMigrationRunStats();
    addModelVersionsIntroduced({
      stats,
      previousMeta: { mappingVersions: { dashboard: '10.2.0' } },
      source: 'mappingVersions',
      targetVersions: { dashboard: '10.2.0', newType: '10.2.0' },
    });

    expect(stats.modelVersionsPerType).toEqual({ newType: 2 });
  });

  it('treats pre-model version (stack) versions as the initial model version', () => {
    const stats = createMigrationRunStats();
    addModelVersionsIntroduced({
      stats,
      previousMeta: { mappingVersions: { dashboard: '8.8.0' } },
      source: 'mappingVersions',
      targetVersions: { dashboard: '10.1.0' },
    });

    expect(stats.modelVersionsPerType).toEqual({ dashboard: 1 });
  });

  it('ignores downgrades and unparsable versions', () => {
    const stats = createMigrationRunStats();
    addModelVersionsIntroduced({
      stats,
      previousMeta: { mappingVersions: { dashboard: '10.3.0', alert: 'not-a-version' } },
      source: 'mappingVersions',
      targetVersions: { dashboard: '10.1.0', alert: '10.2.0' },
    });

    expect(stats.modelVersionsPerType).toEqual({});
  });

  it('does nothing when the index has no stored versions for the given source', () => {
    const stats = createMigrationRunStats();
    addModelVersionsIntroduced({
      stats,
      previousMeta: { mappingVersions: { dashboard: '10.1.0' } },
      source: 'docVersions',
      targetVersions: { dashboard: '10.3.0' },
    });

    expect(stats.modelVersionsPerType).toEqual({});
  });

  it('does not double count model versions written to both mappingVersions and docVersions', () => {
    const stats = createMigrationRunStats();
    const previousMeta = {
      mappingVersions: { dashboard: '10.4.0', alert: '10.1.0' },
      docVersions: { dashboard: '10.2.0', alert: '10.1.0' },
    };
    const targetVersions = { dashboard: '10.5.0', alert: '10.2.0' };

    addModelVersionsIntroduced({ stats, previousMeta, source: 'mappingVersions', targetVersions });
    addModelVersionsIntroduced({ stats, previousMeta, source: 'docVersions', targetVersions });

    expect(stats.modelVersionsPerType).toEqual({ dashboard: 3, alert: 1 });
    expect(getModelVersionsIntroduced(stats)).toBe(4);
  });
});
