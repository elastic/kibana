/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable, optional } from 'inversify';
import { uniq } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import { schema } from '@kbn/config-schema';
import type { TypeOf } from '@kbn/config-schema';
import type { CoreStart, IKibanaResponse, KibanaRequest, Logger } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { Logger as CoreLogger, PluginSetup, PluginStart } from '@kbn/core-di';
import type { CPSServerSetup } from '@kbn/cps/server';
import type { KnowledgeIndicatorReader } from '@kbn/significant-events-plugin/server';
import { CoreStart as CoreStartToken, Request } from '@kbn/core-di-server';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { JUDGE_CASE_REPLAY_PATH } from '../../../common/judge_case_replay';
import type { JudgeCaseReplayResponse } from '../../../common/judge_case_replay';
import {
  TRIAGE_REPLAY_MAX_CONNECTOR_ID_LENGTH,
  TRIAGE_REPLAY_MAX_SIGNALS,
  TRIAGE_REPLAY_MAX_SIGNALS_WITH_CONNECTOR,
  triageReplayDetectionsSchema,
  triageReplaySignalsSchema,
} from '../../../common/triage_replay';
import type {
  TriageReplayDetection,
  TriageReplayResponse,
  TriageReplayUnmapped,
} from '../../../common/triage_replay';
import type { DetectionSignal } from '../../../common/detection_signal';
import { CaseRunRegistry } from '../../agents/detection_triager/case_run_registry';
import {
  createDetectionTriagerRunner,
  DETECTION_TRIAGER_TIMEOUT_MS,
} from '../../agents/detection_triager/detection_triager_runner';
import { EngineHttpError } from '../../lib/errors/engine_http_error';
import { replayStubRunner } from '../../lib/triage/replay_stub_runner';
import { replayTriage } from '../../lib/triage/replay_triage';
import { memoizeDependencyMap } from '../../lib/dependency_map/memoize_dependency_map';
import { DependencyMap } from '../../lib/dependency_map/tokens';
import { AccountScope } from '../../lib/engine/account_scope';
import { DetectionEngineSystemClient, KnowledgeIndicators } from '../../lib/engine/tokens';
import { detectionsToSignals } from '../../lib/triage/detections_to_signals';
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
 * The route answers only when the replay ends, so the socket is idle the whole run. A triage replay
 * with a model runs one triager call per signal in order, each up to its own timeout, so the limit
 * covers the most signals such a replay takes at that timeout, with room for reading evidence.
 */
const JUDGE_CASE_REPLAY_IDLE_SOCKET_MS =
  TRIAGE_REPLAY_MAX_SIGNALS_WITH_CONNECTOR * DETECTION_TRIAGER_TIMEOUT_MS + 5 * 60_000;

const triageBodySchema = schema.object({
  connector_id: schema.maybe(
    schema.string({ minLength: 1, maxLength: TRIAGE_REPLAY_MAX_CONNECTOR_ID_LENGTH })
  ),
  // Let an accepted candidate join with no triager call (#2075). Off by default, as in the engine.
  deterministic_accept: schema.maybe(schema.boolean()),
  // Exactly one of the two. Each entry is checked against its schema in the handler, which names
  // the failing one; this only bounds the lists.
  signals: schema.maybe(
    schema.arrayOf(schema.object({}, { unknowns: 'allow' }), {
      maxSize: TRIAGE_REPLAY_MAX_SIGNALS,
    })
  ),
  // Stored significant-events detections, mapped to signals so the triager reads what Discovery does.
  detections: schema.maybe(
    schema.arrayOf(schema.object({}, { unknowns: 'allow' }), {
      maxSize: TRIAGE_REPLAY_MAX_SIGNALS,
    })
  ),
});

type TriageReplayBody = TypeOf<typeof triageBodySchema>;

interface JudgeCaseReplayBody {
  triage?: TriageReplayBody;
}

/** What a triage body replays, checked entry by entry. */
type TriageInput =
  | { kind: 'signals'; signals: DetectionSignal[] }
  | { kind: 'detections'; detections: TriageReplayDetection[] };

/** The body's signals or detections, each checked against its schema; a 400 names the failing entry. */
const parseTriageInput = ({ signals, detections }: TriageReplayBody): TriageInput => {
  if ((signals === undefined) === (detections === undefined)) {
    throw new EngineHttpError(
      'A triage body takes exactly one of `signals` and `detections`.',
      400
    );
  }
  if (signals !== undefined) {
    const parsed = triageReplaySignalsSchema.safeParse(signals);
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      throw new EngineHttpError(
        `A signal in the body is not a detection signal (${issue?.path.join('.') ?? 'signals'}): ${issue?.message ?? 'invalid'}.`,
        400
      );
    }
    return { kind: 'signals', signals: parsed.data };
  }
  const parsed = triageReplayDetectionsSchema.safeParse(detections);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new EngineHttpError(
      `A detection in the body is not a significant-events detection (${issue?.path.join('.') ?? 'detections'}): ${issue?.message ?? 'invalid'}.`,
      400
    );
  }
  return { kind: 'detections', detections: parsed.data };
};

/**
 * Builds the judge's case for the newest stored signals of the space and returns it, to read the
 * case and measure its budget before the judge exists. Reads only. The signals are read as the
 * space's detection service account; the evidence queries run as the calling user, so a case never
 * carries rows the caller can't read.
 *
 * With a `triage` body it instead runs the signals in the body through the triage steps and the
 * triager, and returns the events they end in. The triager and its tools run as the calling user as
 * well.
 *
 * The stored-signal replay is TEMPORARY debugging tooling for the engine inspector, removed once the
 * engine calls the triager. The `triage` mode stays: nightshift-evals' triager detector calls it to
 * compare the triager with Discovery on the same detections.
 */
@injectable()
export class JudgeCaseReplayRoute extends BaseEngineRoute<JudgeCaseReplayBody> {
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
      'Builds a new-event case for each of the newest stored signals and returns it with its evidence counts and size. Runs the signals evidence queries as the calling user and writes nothing. With a `triage` body, replays the signals in the body through the detection triager (or a stub without `connector_id`) and returns the events they end in.',
  };
  static validate = {
    request: {
      body: schema.maybe(schema.object({ triage: schema.maybe(triageBodySchema) })),
    },
  };

  constructor(
    @inject(EngineRouteContext) ctx: EngineRouteContext,
    @inject(Request) request: KibanaRequest<unknown, unknown, JudgeCaseReplayBody>,
    @inject(DetectionAccountService) private readonly account: DetectionAccountService,
    @inject(AccountScope) private readonly accountScope: AccountScope,
    @inject(CoreStartToken('elasticsearch'))
    private readonly elasticsearch: CoreStart['elasticsearch'],
    @inject(PluginStart<AgentBuilderPluginStart>('agentBuilder'))
    private readonly agentBuilder: AgentBuilderPluginStart,
    @inject(CaseRunRegistry) private readonly caseRuns: CaseRunRegistry,
    @inject(CoreLogger) private readonly logger: Logger,
    @inject(PluginSetup<CPSServerSetup>('cps'))
    @optional()
    private readonly cps: CPSServerSetup | undefined
  ) {
    super(ctx, request);
  }

  // A POST only for its body: the replay writes nothing, so it stays open in every space.
  protected isSpaceGated(): boolean {
    return false;
  }

  protected async execute(): Promise<IKibanaResponse> {
    const triage = this.request.body?.triage;
    return triage ? this.executeTriage(triage) : this.executeStoredReplay();
  }

  /** Replays the signals in the body through the triage steps and the triager. */
  private async executeTriage(triage: TriageReplayBody): Promise<IKibanaResponse> {
    const input = parseTriageInput(triage);
    const inputCount = input.kind === 'signals' ? input.signals.length : input.detections.length;
    if (triage.connector_id && inputCount > TRIAGE_REPLAY_MAX_SIGNALS_WITH_CONNECTOR) {
      throw new EngineHttpError(
        `A triage replay with a connector takes at most ${TRIAGE_REPLAY_MAX_SIGNALS_WITH_CONNECTOR} ${input.kind}, so it ends before the socket closes; got ${inputCount}. Events do not carry across calls, so a batch joins nothing from the one before it.`,
        400
      );
    }

    return this.runAsAccount<TriageReplayResponse>({
      account: this.account,
      fn: ({ accountRequest, spaceId, abortSignal }) =>
        this.accountScope.run({
          accountRequest,
          spaceId,
          runId: uuidv4(),
          fn: async (scope) => {
            // As in the stored replay: the calling user's reader, so a case never carries rows the
            // caller can't read.
            const reader = createEvidenceReader({
              esClient: this.elasticsearch.client.asScoped(this.request).asCurrentUser,
              abortSignal,
            });
            const dependencyMap = memoizeDependencyMap(scope.get(DependencyMap));
            const { connector_id: connectorId, deterministic_accept: deterministicAccept } = triage;
            const runner = connectorId
              ? createDetectionTriagerRunner({
                  execution: this.agentBuilder.execution,
                  request: this.request,
                  registry: this.caseRuns,
                  reader,
                  dependencyMap,
                  connectorId,
                })
              : replayStubRunner;
            const { signals, unmapped } =
              input.kind === 'signals'
                ? { signals: input.signals, unmapped: undefined }
                : await this.mapDetections({
                    detections: input.detections,
                    knowledge: scope.get(KnowledgeIndicators),
                    spaceId,
                  });

            return {
              ...(unmapped ? { unmapped_detections: unmapped } : {}),
              triage: await replayTriage({
                signals,
                runner,
                runnerKind: connectorId ? 'triager' : 'stub',
                reader,
                dependencyMap,
                deterministicAccept,
                logger: this.logger,
                abortSignal,
              }),
            };
          },
        }),
    });
  }

  /** Maps the body's detections to signals with the queries and services of their sources. */
  private async mapDetections({
    detections,
    knowledge,
    spaceId,
  }: {
    detections: TriageReplayDetection[];
    knowledge: Pick<KnowledgeIndicatorReader, 'listQueries' | 'listFeatures'>;
    spaceId: string;
  }): Promise<{ signals: DetectionSignal[]; unmapped: TriageReplayUnmapped[] }> {
    const sourceIds = uniq(detections.map(({ source_id: sourceId }) => sourceId));
    const [knowledgeIndicators, features] = await Promise.all([
      knowledge.listQueries({ sourceIds }),
      knowledge.listFeatures({ sourceIds, types: ['entity'] }),
    ]);
    return detectionsToSignals({
      detections,
      knowledgeIndicators,
      features,
      spaceId,
      cpsEnabled: this.cps?.getCpsEnabled() ?? false,
    });
  }

  private async executeStoredReplay(): Promise<IKibanaResponse> {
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
