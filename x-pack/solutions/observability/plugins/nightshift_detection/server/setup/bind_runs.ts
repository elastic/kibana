/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContainerModuleLoadOptions } from 'inversify';
import { OnSetup } from '@kbn/core-di';
import { CoreSetup } from '@kbn/core-di-server';
import { EngineHealthService } from '../lib/health/engine_health_service';
import { runSummariesDataStream } from '../lib/runs/run_summaries_data_stream';
import { RunSummaryStore } from '../lib/runs/run_summary_store';

/**
 * Registers the run summaries' data stream, which Core creates on the first write, and binds what
 * writes and reads them.
 */
export function bindRuns({ bind }: ContainerModuleLoadOptions): void {
  bind(OnSetup).toResolvedValue(
    (dataStreams) => () => {
      dataStreams.registerDataStream(runSummariesDataStream);
    },
    [CoreSetup('dataStreams')]
  );
  // Stateless: they hold only start contracts, so one serves every request.
  bind(RunSummaryStore).toSelf().inSingletonScope();
  bind(EngineHealthService).toSelf().inSingletonScope();
}
