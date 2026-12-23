/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { v4 as uuidv4 } from 'uuid';
import type { CoreStart, IKibanaResponse, KibanaRequest, Logger } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { Logger as CoreLogger } from '@kbn/core-di';
import { CoreStart as CoreStartToken, Request } from '@kbn/core-di-server';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { JUDGE_CASE_REPLAY_PATH } from '../../../common/judge_case_replay';
import type { JudgeCaseReplayResponse } from '../../../common/judge_case_replay';
import { memoizeDependencyMap } from '../../lib/dependency_map/memoize_dependency_map';
import { DependencyMap } from '../../lib/dependency_map/tokens';
import { AccountScope } from '../../lib/engine/account_scope';
import { DetectionEngineSystemClient } from '../../lib/engine/tokens';
import { JUDGE_CASE_SETTINGS } from '../../lib/judge_case/constants';
import { createEvidenceReader } from '../../lib/judge_case/evidence_reader';
import { replayCases } from '../../lib/judge_case/replay_cases';
import { resolveNodes } from '../../lib/triage/joins/resolve_nodes';
import { DetectionAccountService } from '../../lib/service_account/detection_account';
import { DetectionSignalStore } from '../../lib/signals/signal_store';
import { BaseEngineRoute } from '../base_engine_route';
import { EngineRouteContext } from '../engine_route_context';
import { compareReplayedSignals } from './compare_replayed_signals';
import { readReplayedDependencies } from './read_replayed_dependencies';
import { getReplayedIdentity } from './replayed_identity';
import { replayJoins } from './replayed_joins';

/**
 * A replay reads the evidence of every series one after another, which can outlast Kibana's
 * default socket idle timeout (120 seconds), so the route sets its own.
 */
const JUDGE_CASE_REPLAY_IDLE_SOCKET_MS = 5 * 60_000;

/**
 * Builds the judge's case for the newest stored signals of the space and returns it, to read the
 * case and measure its budget before the judge exists. Reads only. The signals are read as the
 * space's detection service account; the evidence queries run as the calling user, so a case never
 * carries rows the caller can't read.
 *
 * TEMPORARY: debugging and measurement tooling with no production caller. The route is removed once
 * the engine calls the triager.
 */
@injectable()
export class JudgeCaseReplayRoute extends BaseEngineRoute {
  static method = 'post' as const;
  static path = JUDGE_CASE_REPLAY_PATH;
  static security: RouteSecurity = {
    authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage] },
  };
  static options = {
    access: 'internal' as const,
    timeout: { idleSocket: JUDGE_CASE_REPLAY_IDLE_SOCKET_MS },
    summary: 'Replay the newest stored signals of this space through the judge case',
    description:
      'Builds a new-event case for each of the newest stored signals and returns it with its evidence counts and size. Runs the signals evidence queries as the calling user and writes nothing.',
  };
  static validate = false as const;

  constructor(
    @inject(EngineRouteContext) ctx: EngineRouteContext,
    @inject(Request) request: KibanaRequest,
    @inject(DetectionAccountService) private readonly account: DetectionAccountService,
    @inject(AccountScope) private readonly accountScope: AccountScope,
    @inject(CoreStartToken('elasticsearch'))
    private readonly elasticsearch: CoreStart['elasticsearch'],
    @inject(CoreLogger) private readonly logger: Logger
  ) {
    super(ctx, request);
  }

  // A POST only for its body: the replay writes nothing, so it stays open in every space.
  protected isSpaceGated(): boolean {
    return false;
  }

  protected async execute(): Promise<IKibanaResponse> {
    return this.runAsAccount<JudgeCaseReplayResponse>({
      account: this.account,
      fn: ({ accountRequest, spaceId, abortSignal }) =>
        this.accountScope.run({
          accountRequest,
          spaceId,
          runId: uuidv4(),
          fn: async (scope) => {
            const signals = await scope
              .get(DetectionSignalStore)
              // The search needs a size: the evidence reader's query cap, since a series past it
              // would get no evidence read anyway.
              .readNewest({
                spaceId,
                limit: JUDGE_CASE_SETTINGS.max_evidence_queries_per_run,
                abortSignal,
              });
            // One reader for the request, as the calling user: a case never carries rows the caller can't read.
            const reader = createEvidenceReader({
              esClient: this.elasticsearch.client.asScoped(this.request).asCurrentUser,
              abortSignal,
            });
            const replayed = await replayCases({ signals, reader, now: Date.now() });
            // TEMPORARY (debugging view until #2080): remove with compare_replayed_signals.ts.
            const baselines = await compareReplayedSignals({
              signals,
              store: scope.get(DetectionSignalStore),
              esClient: scope.get(DetectionEngineSystemClient),
              spaceId,
              logger: this.logger,
              abortSignal,
            });
            // Temporary: the signal's series and identity outcome, until the working set exists (#2080).
            const cases = replayed.map((entry, index) => ({
              ...entry,
              identity: getReplayedIdentity(signals[index]),
            }));

            const dependencyMap = memoizeDependencyMap(scope.get(DependencyMap));
            const nodes = await resolveNodes({ signals, dependencyMap, logger: this.logger });
            const dependencies = await readReplayedDependencies({
              signals,
              nodes,
              dependencyMap,
              logger: this.logger,
            });
            const joins = await replayJoins({
              signals,
              nodes,
              comparisons: new Map(
                signals.flatMap(({ group_hash: groupHash }, index) => {
                  const comparison = baselines[index]?.comparison;
                  return comparison ? [[groupHash, comparison] as const] : [];
                })
              ),
              dependencyMap,
              logger: this.logger,
            });

            return {
              cases: cases.map((entry, index) => ({
                ...entry,
                baseline: baselines[index],
                dependencies: dependencies[index],
                joins: joins[index],
              })),
              reader: reader.stats(),
            };
          },
        }),
    });
  }
}
