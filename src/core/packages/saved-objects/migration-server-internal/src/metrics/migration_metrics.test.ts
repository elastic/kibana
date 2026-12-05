/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Meter } from '@opentelemetry/api';
import { MigrationMetrics } from './migration_metrics';
import { createMigrationRunStats, type MigrationRunStats } from './migration_run_stats';

const createMeterMock = () => {
  const histogram = { record: jest.fn() };
  const counters: Record<string, { add: jest.Mock }> = {};
  const meter = {
    createHistogram: jest.fn(() => histogram),
    createCounter: jest.fn((name: string) => {
      counters[name] = { add: jest.fn() };
      return counters[name];
    }),
  } as unknown as Meter;
  return { meter, histogram, counters };
};

describe('MigrationMetrics', () => {
  const migrator = '.kibana_task_manager';
  const commonAttributes = {
    'kibana.saved_objects.migrations.migrator': migrator,
    'kibana.saved_objects.migrations.migrator_node': true,
  };

  let meterMock: ReturnType<typeof createMeterMock>;
  let migrationMetrics: MigrationMetrics;

  const documentsCounter = () => meterMock.counters['kibana.saved_objects.migrations.documents'];
  const modelVersionsCounter = () =>
    meterMock.counters['kibana.saved_objects.migrations.model_versions'];

  const record = (stats: Partial<MigrationRunStats>, error?: Error) =>
    migrationMetrics.recordMigratorRun({
      migrator,
      durationMs: 42,
      stats: { ...createMigrationRunStats(), ...stats },
      error,
    });

  beforeEach(() => {
    meterMock = createMeterMock();
    migrationMetrics = new MigrationMetrics({ migratorNode: true, meter: meterMock.meter });
  });

  it('creates the instruments on the provided meter', () => {
    expect(meterMock.meter.createHistogram).toHaveBeenCalledWith(
      'kibana.saved_objects.migrations.time',
      expect.objectContaining({ unit: 'ms' })
    );
    expect(meterMock.meter.createCounter).toHaveBeenCalledWith(
      'kibana.saved_objects.migrations.documents',
      expect.objectContaining({ unit: '{document}' })
    );
    expect(meterMock.meter.createCounter).toHaveBeenCalledWith(
      'kibana.saved_objects.migrations.model_versions',
      expect.objectContaining({ unit: '{model_version}' })
    );
  });

  it('records a no-op run', () => {
    record({});

    expect(meterMock.histogram.record).toHaveBeenCalledTimes(1);
    expect(meterMock.histogram.record).toHaveBeenCalledWith(42, {
      ...commonAttributes,
      'kibana.saved_objects.migrations.outcome': 'noop',
    });
    expect(documentsCounter().add).not.toHaveBeenCalled();
    expect(modelVersionsCounter().add).not.toHaveBeenCalled();
  });

  it('records a run that migrated documents', () => {
    record({ mappingsUpdated: true, documentsMigrated: 2175 });

    expect(meterMock.histogram.record).toHaveBeenCalledWith(42, {
      ...commonAttributes,
      'kibana.saved_objects.migrations.outcome': 'documents_migrated',
    });
    expect(documentsCounter().add).toHaveBeenCalledWith(2175, commonAttributes);
    expect(modelVersionsCounter().add).not.toHaveBeenCalled();
  });

  it('records a run that introduced model versions', () => {
    record({ mappingsUpdated: true, modelVersionsPerType: { dashboard: 3, alert: 1 } });

    expect(meterMock.histogram.record).toHaveBeenCalledWith(42, {
      ...commonAttributes,
      'kibana.saved_objects.migrations.outcome': 'mappings_updated',
    });
    expect(modelVersionsCounter().add).toHaveBeenCalledWith(4, commonAttributes);
    expect(documentsCounter().add).not.toHaveBeenCalled();
  });

  it('records a failed run, including the work done before failing', () => {
    record(
      { mappingsUpdated: true, documentsMigrated: 250, modelVersionsPerType: { dashboard: 1 } },
      new Error('Something went wrong')
    );

    expect(meterMock.histogram.record).toHaveBeenCalledWith(42, {
      ...commonAttributes,
      'kibana.saved_objects.migrations.outcome': 'failed',
      'error.type': 'Something went wrong',
    });
    expect(documentsCounter().add).toHaveBeenCalledWith(250, commonAttributes);
    expect(modelVersionsCounter().add).toHaveBeenCalledWith(1, commonAttributes);
  });

  it('marks runs from nodes without the migrator role', () => {
    migrationMetrics = new MigrationMetrics({ migratorNode: false, meter: meterMock.meter });
    record({});

    expect(meterMock.histogram.record).toHaveBeenCalledWith(42, {
      ...commonAttributes,
      'kibana.saved_objects.migrations.migrator_node': false,
      'kibana.saved_objects.migrations.outcome': 'noop',
    });
  });
});
