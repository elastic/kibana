/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import type { KibanaRequest } from '@kbn/core/server';
import { AccountScope } from './account_scope';
import { EngineRunner } from './run_engine';
import { ScheduledTriage } from '../triage/scheduled_triage';
import type { TickResult } from '../../../common/tick';
import { RunContext } from './tokens';
import { MINUTE_MS } from '../../../common/time';

/**
 * Runs one engine tick as the account behind a request. It builds a scope for that tick, binds the
 * tick's context in it, and resolves the `EngineRunner` in the fork, so the runner itself knows no
 * identity.
 */
@injectable()
export class ScopedTickRunner {
  constructor(@inject(AccountScope) private readonly accountScope: AccountScope) {}

  /**
   * @param accountRequest A request authenticated as the space's detection service account.
   * @param runId The id the run's summary and activity are stored under.
   * @param onRunnerStart Called right before the runner starts. From then on the runner stores
   *   the run's summary, also when it throws; a failure before it leaves the caller to do it.
   */
  public async run({
    accountRequest,
    accountId,
    spaceId,
    runId,
    skipBacklog,
    abortSignal,
    onRunnerStart,
  }: {
    accountRequest: KibanaRequest;
    accountId: string;
    spaceId: string;
    runId: string;
    skipBacklog: boolean;
    abortSignal: AbortSignal;
    onRunnerStart: () => void;
  }): Promise<TickResult> {
    const now = Date.now();

    return this.accountScope.run({
      accountRequest,
      spaceId,
      runId,
      fn: (scope) => {
        // What the tick provides to the runner. The runner is bound in the fork too, so its
        // dependencies resolve from here.
        scope.bind(RunContext).toConstantValue({
          spaceId,
          runId,
          accountId,
          scheduledMinute: Math.floor(now / MINUTE_MS) * MINUTE_MS,
        });
        scope.bind(EngineRunner).toSelf();
        scope.bind(ScheduledTriage).toSelf();

        const runner = scope.get(EngineRunner);
        onRunnerStart();

        return runner.run({ now, skipBacklog, abortSignal });
      },
    });
  }
}
