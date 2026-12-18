/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  metrics,
  ValueType,
  type Attributes,
  type Counter,
  type Histogram,
  type Meter,
} from '@opentelemetry/api';
import {
  getMigrationOutcome,
  getModelVersionsIntroduced,
  type MigrationRunStats,
} from './migration_run_stats';

const MIGRATIONS_METER_NAME = 'kibana.saved_objects.migrations';

const MIGRATOR_ATTRIBUTE = 'kibana.saved_objects.migrations.migrator';
const MIGRATOR_NODE_ATTRIBUTE = 'kibana.saved_objects.migrations.migrator_node';
const OUTCOME_ATTRIBUTE = 'kibana.saved_objects.migrations.outcome';

export interface RecordMigrationRunParams {
  /** The index prefix of the migrator, e.g. `.kibana_task_manager` */
  migrator: string;
  /** Duration of the migrator run, in milliseconds */
  durationMs: number;
  /** What the migrator did during the run */
  stats: MigrationRunStats;
  /** The error the migrator failed with, if any */
  error?: Error;
}

/**
 * Records the OTel metrics of the `kibana.saved_objects.migrations` meter for each migrator run.
 */
export interface MigrationMetricsRecorder {
  recordMigratorRun(params: RecordMigrationRunParams): void;
}

export class MigrationMetrics implements MigrationMetricsRecorder {
  private readonly time: Histogram;
  private readonly documents: Counter;
  private readonly modelVersions: Counter;
  private readonly migratorNode: boolean;

  constructor({
    migratorNode,
    meter = metrics.getMeter(MIGRATIONS_METER_NAME),
  }: {
    /** Whether this Kibana node has the `migrator` role */
    migratorNode: boolean;
    meter?: Meter;
  }) {
    this.migratorNode = migratorNode;
    this.time = meter.createHistogram('kibana.saved_objects.migrations.time', {
      description:
        'Time to run the migration for each index (refer to attribute "kibana.saved_objects.migrations.migrator"), by outcome',
      unit: 'ms',
      valueType: ValueType.DOUBLE,
    });
    this.documents = meter.createCounter('kibana.saved_objects.migrations.documents', {
      description: 'Number of saved object documents transformed and written by the migration',
      unit: '{document}',
      valueType: ValueType.INT,
    });
    this.modelVersions = meter.createCounter('kibana.saved_objects.migrations.model_versions', {
      description:
        'Number of model versions introduced by the migration, summed across saved object types',
      unit: '{model_version}',
      valueType: ValueType.INT,
    });
  }

  public recordMigratorRun({ migrator, durationMs, stats, error }: RecordMigrationRunParams) {
    const attributes: Attributes = {
      [MIGRATOR_ATTRIBUTE]: migrator,
      [MIGRATOR_NODE_ATTRIBUTE]: this.migratorNode,
    };

    this.time.record(durationMs, {
      ...attributes,
      [OUTCOME_ATTRIBUTE]: error ? 'failed' : getMigrationOutcome(stats),
      // Ideally, we had codes for each error instead.
      ...(error ? { 'error.type': error.message } : {}),
    });

    // Failed runs may still have written documents / model versions before failing
    if (stats.documentsMigrated > 0) {
      this.documents.add(stats.documentsMigrated, attributes);
    }
    const modelVersionsIntroduced = getModelVersionsIntroduced(stats);
    if (modelVersionsIntroduced > 0) {
      this.modelVersions.add(modelVersionsIntroduced, attributes);
    }
  }
}
