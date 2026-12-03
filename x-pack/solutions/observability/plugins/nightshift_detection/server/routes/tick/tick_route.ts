/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { schema } from '@kbn/config-schema';
import { inject, injectable } from 'inversify';
import type { IKibanaResponse, KibanaRequest, Logger } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { Logger as CoreLogger } from '@kbn/core-di';
import { Request } from '@kbn/core-di-server';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import type { DetectionEngineTickBody } from '../../../common/tick';
import { ScopedTickRunner } from '../../lib/engine/scoped_tick_runner';
import { getErrorMessage } from '../../lib/errors/get_error_message';
import { createRefusedRunSummary } from '../../lib/runs/create_run_summary';
import { RunSummaryStore } from '../../lib/runs/run_summary_store';
import { DetectionAccountService } from '../../lib/service_account/detection_account';
import { BaseEngineRoute } from '../base_engine_route';
import { DETECTION_ENGINE_API_PATH } from '../../../common/constants';
import { EngineRouteContext } from '../engine_route_context';

/**
 * A tick can run for as long as the engine's budget and the workflow's timeout, which is longer
 * than Kibana's default socket idle timeout (120 seconds), so the route sets its own.
 */
const TICK_IDLE_SOCKET_MS = 5 * 60_000;

/** Runs one tick of the engine in the current space, as the space's detection service account. */
@injectable()
export class TickRoute extends BaseEngineRoute<DetectionEngineTickBody> {
  static method = 'post' as const;
  static path = `${DETECTION_ENGINE_API_PATH}/_tick`;
  static security: RouteSecurity = {
    authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage] },
  };
  static options = {
    access: 'internal' as const,
    timeout: { idleSocket: TICK_IDLE_SOCKET_MS },
    summary: 'Run one tick of the detection engine in this space',
    description:
      'Runs every due detection strategy of the space and stores the signals it finds. The space runs as its detection service account; a user is swapped for the account, any other service account is refused.',
  };
  static validate = {
    request: {
      body: schema.object({ skip_backlog: schema.boolean({ defaultValue: false }) }),
    },
  };

  constructor(
    @inject(EngineRouteContext) ctx: EngineRouteContext,
    @inject(Request) request: KibanaRequest<unknown, unknown, DetectionEngineTickBody>,
    @inject(DetectionAccountService) private readonly account: DetectionAccountService,
    @inject(ScopedTickRunner) private readonly tick: ScopedTickRunner,
    @inject(RunSummaryStore) private readonly runSummaries: Pick<RunSummaryStore, 'write'>,
    @inject(CoreLogger) private readonly logger: Logger
  ) {
    super(ctx, request);
  }

  protected async execute(): Promise<IKibanaResponse> {
    const runId = uuidv4();
    const startedAt = Date.now();
    let runnerStarted = false;

    try {
      return await this.runAsAccount({
        account: this.account,
        fn: ({ accountRequest, spaceId, abortSignal }) =>
          this.tick.run({
            accountRequest,
            spaceId,
            runId,
            skipBacklog: this.request.body.skip_backlog,
            abortSignal,
            onRunnerStart: () => {
              runnerStarted = true;
            },
          }),
      });
    } catch (error) {
      // Once the runner started, it stored the summary of its own failure.
      if (!runnerStarted) {
        await this.recordRefusal({ runId, startedAt, error });
      }
      throw error;
    }
  }

  /**
   * Stores the summary of a tick that failed before the runner, so health and the run list show
   * why the space stopped running. It must never replace the refusal with another error.
   */
  private async recordRefusal({
    runId,
    startedAt,
    error,
  }: {
    runId: string;
    startedAt: number;
    error: unknown;
  }): Promise<void> {
    try {
      await this.runSummaries.write(
        createRefusedRunSummary({
          runId,
          spaceId: this.getSpaceId(),
          startedAt,
          endedAt: Date.now(),
          error,
        })
      );
    } catch (writeError) {
      this.logger.warn(
        `Could not store the summary of refused run [${runId}]: ${getErrorMessage(writeError)}`
      );
    }
  }
}
