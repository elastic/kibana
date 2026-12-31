/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable, optional } from 'inversify';
import { v4 as uuidv4 } from 'uuid';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type {
  CoreStart as CoreStartServices,
  IKibanaResponse,
  KibanaRequest,
  Logger,
  PluginInitializerContext,
} from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { Logger as CoreLogger, PluginStart } from '@kbn/core-di';
import { CoreStart, PluginInitializer, Request } from '@kbn/core-di-server';
import { resolveNightshiftModelForRequest } from '@kbn/nightshift-ai';
import type { InferenceManagementPluginStart } from '@kbn/search-inference-endpoints/server';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import type { TriagerReplayResponse } from '../../../common/triager_replay';
import { TRIAGER_REPLAY_PATH } from '../../../common/triager_replay';
import { NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID } from '../../../common/constants';
import type { NightshiftDetectionConfig } from '../../config';
import { getErrorMessage } from '../../lib/errors/get_error_message';
import { AccountScope } from '../../lib/engine/account_scope';
import type { SignalEvidenceRef } from '../../lib/judge_case/detection_case_builder';
import { replayCases } from '../../lib/judge_case/replay_cases';
import { createCircuitBreaker } from '../../lib/triage/triager/circuit_breaker';
import { createTriagerAgentRunner } from '../../lib/triage/triager/create_agent_runner';
import { getCapacity, planBatches } from '../../lib/triage/triager/plan_triage';
import { runTriager } from '../../lib/triage/triager/run_triager';
import {
  createTriagerBudget,
  createTriagerSettings,
} from '../../lib/triage/triager/triager_policy';
import type { TriageCandidate, TriageCase } from '../../lib/triage/triager/types';
import type { RunTriagerDeps } from '../../lib/triage/triager/run_triager';
import { DetectionAccountService } from '../../lib/service_account/detection_account';
import { DetectionSignalStore } from '../../lib/signals/signal_store';
import { BaseEngineRoute } from '../base_engine_route';
import { EngineRouteContext } from '../engine_route_context';

/** Match the idle connection timeout of Agent Builder's execution routes. */
const TRIAGER_REPLAY_IDLE_SOCKET_MS = 15 * 60_000;

/** The newest stored signals a replay triages: one batch. */
const REPLAY_SIGNAL_LIMIT = 10;

/**
 * Runs the triager for real on the newest stored signals of the space: reads them, builds their
 * cases, plans the batches, calls the agent as the space's detection service account and returns
 * each case's result with what the run recorded. It writes nothing, and its day total starts at 0
 * because nothing reads the run summaries here yet.
 *
 * TEMPORARY: debugging tooling until the engine calls the triager. It goes with
 * `judge_case_replay_route.ts`.
 */
@injectable()
export class TriagerReplayRoute extends BaseEngineRoute {
  static method = 'post' as const;
  static path = TRIAGER_REPLAY_PATH;
  static security: RouteSecurity = {
    authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage] },
  };
  static options = {
    access: 'internal' as const,
    timeout: { idleSocket: TRIAGER_REPLAY_IDLE_SOCKET_MS },
    summary: 'Run the triager on the newest stored signals of this space',
    description:
      'Builds cases from the newest Nightshift signals and runs the triager as the space detection service account.',
  };
  static validate = false as const;

  constructor(
    @inject(EngineRouteContext) ctx: EngineRouteContext,
    @inject(Request) request: KibanaRequest,
    @inject(DetectionAccountService) private readonly account: DetectionAccountService,
    @inject(AccountScope) private readonly accountScope: AccountScope,
    @inject(PluginInitializer('config'))
    private readonly config: PluginInitializerContext['config'],
    @inject(PluginStart<AgentBuilderPluginStart>('agentBuilder'))
    @optional()
    private readonly agentBuilder: AgentBuilderPluginStart | undefined,
    @inject(CoreLogger) private readonly logger: Logger,
    @inject(PluginStart<InferenceServerStart>('inference'))
    private readonly inference: InferenceServerStart,
    @inject(CoreStart('savedObjects'))
    private readonly savedObjects: CoreStartServices['savedObjects'],
    @inject(CoreStart('uiSettings')) private readonly uiSettings: CoreStartServices['uiSettings'],
    @inject(PluginStart<InferenceManagementPluginStart>('searchInferenceEndpoints'))
    @optional()
    private readonly searchInferenceEndpoints?: InferenceManagementPluginStart
  ) {
    super(ctx, request);
  }

  // The replay makes model calls but writes nothing, so it stays open in every space like the case replay.
  protected isSpaceGated(): boolean {
    return false;
  }

  protected async execute(): Promise<IKibanaResponse> {
    const { agentBuilder } = this;
    return this.runAsAccount<TriagerReplayResponse>({
      account: this.account,
      fn: ({ accountRequest, accountId, spaceId, abortSignal }) =>
        this.accountScope.run({
          accountRequest,
          spaceId,
          runId: uuidv4(),
          fn: async (scope): Promise<TriagerReplayResponse> => {
            const settings = createTriagerSettings(
              this.config.get<NightshiftDetectionConfig>().triager
            );
            const values = settings.get(spaceId);
            const signals = await scope
              .get(DetectionSignalStore)
              .readNewest({ spaceId, limit: REPLAY_SIGNAL_LIMIT, abortSignal });
            const replayed = replayCases({ signals, now: Date.now() });
            const cases = new Map<string, TriageCase>();
            const refs = new Map<string, SignalEvidenceRef>();
            const candidates: TriageCandidate[] = [];
            const failures: TriagerReplayResponse['failures'] = [];
            replayed.forEach((entry, index) => {
              const { group_hash: caseId, data } = signals[index];
              if ('error' in entry) {
                failures.push({ caseId, reason: entry.error });
                return;
              }
              const candidate: TriageCandidate = {
                caseId,
                groupHash: caseId,
                strategyId: data.strategy,
                queue: data.source_id ?? data.strategy,
                at: data.bucket_end,
              };
              candidates.push(candidate);
              cases.set(caseId, { candidate, judgeCase: entry.case });
              refs.set(caseId, {
                caseId,
                strategy: data.strategy,
                strategyVersion: data.strategy_version,
                fingerprint: data.fingerprint,
                source_id: data.source_id,
                bucketStart: data.bucket_start,
              });
            });

            const budget = createTriagerBudget({ settings: values, callsToday: 0 });
            const plan = planBatches({
              candidates,
              capacity: getCapacity({
                callsLeft: budget.remaining(),
                now: Date.now(),
                timeoutMs: values.timeoutMs,
              }),
            });
            const activity: TriagerReplayResponse['activity'] = [];
            let judge: RunTriagerDeps['judge'];
            if (values.mode === 'judge' && agentBuilder) {
              judge = {
                runner: createTriagerAgentRunner({
                  agentBuilder,
                  request: this.request,
                  expectedServiceAccountId: accountId,
                  abortSignal,
                  logger: this.logger,
                  resolveConnectorId: () =>
                    resolveNightshiftModelForRequest({
                      request: accountRequest,
                      inference: this.inference,
                      searchInferenceEndpoints: this.searchInferenceEndpoints,
                      savedObjects: this.savedObjects,
                      uiSettings: this.uiSettings,
                      step: 'detectionTriager',
                    }),
                  getBatchData: (batchCases) => {
                    const selected = batchCases.map(({ candidate, judgeCase }) => {
                      const ref = refs.get(candidate.caseId);
                      if (!ref) throw new Error(`Missing signal reference for ${candidate.caseId}`);
                      return {
                        ref,
                        attachment: {
                          detection_id: candidate.caseId,
                          source_id: ref.source_id,
                          case: judgeCase,
                        },
                      };
                    });
                    return {
                      cases: selected.map(({ attachment }) => attachment),
                      plan: { signals: selected.map(({ ref }) => ref) },
                    };
                  },
                }),
                ensureAgent: async () => {
                  try {
                    const registry = await agentBuilder.agents.getRegistry({
                      request: this.request,
                    });
                    const agent = await registry.get(NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID);
                    if (agent.service_account_id !== accountId) {
                      throw new Error(
                        'The detection triager is not bound to the space’s detection account'
                      );
                    }
                  } catch (error) {
                    this.logger.error(
                      `Could not prepare the detection triager: ${getErrorMessage(error)}`
                    );
                    throw error;
                  }
                },
              };
            }
            const results = await runTriager(
              {
                spaceId,
                batches: plan.batches,
                templated: plan.templated,
                cases,
                timeoutPolicy: 'agent',
              },
              {
                judge,
                settings,
                budget,
                breaker: createCircuitBreaker(),
                activity: {
                  record: ({ judge: audit, ...entry }, context) => {
                    if (audit) {
                      const { answer: _answer, ...metadata } = audit;
                      activity.push({ ...entry, ...context, judge: metadata });
                    } else {
                      activity.push({ ...entry, ...context });
                    }
                  },
                },
                logger: this.logger,
                now: Date.now,
              }
            );

            return {
              mode: values.mode,
              signals: { read: signals.length, mapped: cases.size },
              failures,
              superseded: plan.superseded.map(({ caseId }) => caseId),
              calls: budget.callsMade,
              results,
              activity,
            };
          },
        }),
    });
  }
}
