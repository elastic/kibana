/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import type { EngineHealth } from '../../../common/health';
import { RunSummaryStore } from '../runs/run_summary_store';
import { DetectionAccountService } from '../service_account/detection_account';
import { DetectionStateClient } from '../state/detection_state_client';
import { StrategyCatalog } from '../strategies/strategy_catalog';
import { computeHealth } from './compute_health';

/** Reads what the engine's health is computed from, as kibana_system, and computes it. */
@injectable()
export class EngineHealthService {
  constructor(
    @inject(StrategyCatalog) private readonly catalog: StrategyCatalog,
    @inject(RunSummaryStore) private readonly summaries: Pick<RunSummaryStore, 'readRecent'>,
    @inject(DetectionStateClient)
    private readonly state: Pick<DetectionStateClient, 'readGeneratorStates'>,
    @inject(DetectionAccountService)
    private readonly account: Pick<DetectionAccountService, 'getDetectionEngineAccountId'>
  ) {}

  /** The engine's health in a space at `now` (epoch milliseconds). */
  public async getHealth({
    spaceId,
    now,
  }: {
    spaceId: string;
    now: number;
  }): Promise<EngineHealth> {
    const descriptors = this.catalog.list().map(({ descriptor }) => descriptor);
    const [recent, processedUntil, accountId] = await Promise.all([
      this.summaries.readRecent({ spaceId, now }),
      this.state.readGeneratorStates({ spaceId, strategyIds: descriptors.map(({ id }) => id) }),
      this.account.getDetectionEngineAccountId({ spaceId }),
    ]);

    return {
      ...computeHealth({
        now,
        descriptors,
        summaries: recent.lastHour,
        processedUntil,
        isSetUp: accountId !== undefined,
        // Nothing pauses a space before #2086.
        isPaused: false,
      }),
      judge_calls_today: recent.judgeCallsToday,
      cost_today_usd: recent.costTodayUsd,
    };
  }
}
