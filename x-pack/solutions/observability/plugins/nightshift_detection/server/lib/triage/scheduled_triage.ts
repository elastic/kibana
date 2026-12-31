/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable, optional } from 'inversify';
import { createHash } from 'crypto';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type {
  CoreStart as CoreStartServices,
  ElasticsearchClient,
  KibanaRequest,
  Logger,
  PluginInitializerContext,
} from '@kbn/core/server';
import { Logger as CoreLogger, PluginStart } from '@kbn/core-di';
import { CoreStart, PluginInitializer, Request } from '@kbn/core-di-server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { InferenceManagementPluginStart } from '@kbn/search-inference-endpoints/server';
import { resolveNightshiftModelForRequest } from '@kbn/nightshift-ai';
import {
  AGENT_BUILDER_INVOKE_BOUND_AGENTS_PRIVILEGE,
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
} from '../../../common/constants';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { IDependencyMap } from '../../../common/dependency_map';
import type { NightshiftDetectionConfig } from '../../config';
import { ActivityLog } from '../activity/activity_log';
import { memoizeDependencyMap } from '../dependency_map/memoize_dependency_map';
import { DependencyMap } from '../dependency_map/tokens';
import {
  DetectionEngineDataClient,
  DetectionEngineSystemClient,
  RunContext,
} from '../engine/tokens';
import { EventStore, getEventBaselineWindows, type StoredEvent } from '../events/event_store';
import { getMemberSignalRefs, toSignalRef } from '../triager_case/signal_evidence_refs';
import { buildCaseTopology } from '../triager_case/case_topology';
import type { CaseTopology } from '../triager_case/case_topology';
import { DetectionSignalStore } from '../signals/signal_store';
import { DetectionStateClient } from '../state';
import { StrategyCatalog } from '../strategies/strategy_catalog';
import {
  applyTriageOutcome,
  isOpenEvent,
  toCaseEvent,
  toJoinEvent,
  toMemberEvidenceRef,
} from './apply_triage_outcome';
import { readBaselineInputs } from './baseline/read_baseline_inputs';
import { decideSignalTriage } from './decide_signal_triage';
import { readJoinDependencies } from './joins/read_join_dependencies';
import { resolveNodes } from './joins/resolve_nodes';
import { toJoinSignal } from './joins/to_join_inputs';
import { publishTriageQueue, type QueueEntry, type TriageRunCounts } from './publish_triage_queue';
import { createSignalTriageResolver } from './resolve_signal_triage';
import { TriageQueue, type TriagePublication } from './triage_queue_store';
import { triageQueueDataStream } from './triage_queue_data_stream';
import { createCircuitBreaker } from './triager/circuit_breaker';
import {
  createTriagerAgentRunner,
  type CreateTriagerAgentRunnerParams,
} from './triager/create_agent_runner';
import type { TriagerMode } from '../../../common/detection_triage';
import { getErrorMessage } from '../errors/get_error_message';
import type { RunTriagerDeps } from './triager/run_triager';
import { createTriagerBudget, createTriagerSettings } from './triager/triager_policy';

interface CoveredWindow {
  from: number;
  to: number;
}
// Keep recent revisions eligible across a run boundary and clock differences between nodes.
const QUEUE_SCAN_OVERLAP_MS = 10 * 60_000;

export interface ScheduledTriageResult extends TriageRunCounts {
  triager: { calls: number; template_fallbacks: number };
}

const latestMemberTime = ({ event }: StoredEvent): number =>
  event.members.reduce((latest, member) => Math.max(latest, member.last_seen), event.created_at);

/** Runs triage within the scheduled tick's space lock and account scope. */
@injectable()
export class ScheduledTriage {
  constructor(
    @inject(RunContext) private readonly runContext: RunContext,
    @inject(TriageQueue) private readonly queue: TriageQueue,
    @inject(EventStore) private readonly events: EventStore,
    @inject(ActivityLog) private readonly activity: ActivityLog,
    @inject(DetectionSignalStore) private readonly signals: DetectionSignalStore,
    @inject(DependencyMap) private readonly topology: IDependencyMap,
    @inject(DetectionEngineSystemClient) private readonly esClient: ElasticsearchClient,
    @inject(DetectionEngineDataClient) private readonly dataClient: ElasticsearchClient,
    @inject(StrategyCatalog) private readonly strategies: StrategyCatalog,
    @inject(DetectionStateClient) private readonly state: DetectionStateClient,
    @inject(Request) private readonly request: KibanaRequest,
    @inject(PluginInitializer('config'))
    private readonly config: PluginInitializerContext['config'],
    @inject(PluginStart('inference')) private readonly inference: InferenceServerStart,
    @inject(CoreStart('savedObjects'))
    private readonly savedObjects: CoreStartServices['savedObjects'],
    @inject(CoreStart('uiSettings')) private readonly uiSettings: CoreStartServices['uiSettings'],
    @inject(CoreLogger) private readonly logger: Logger,
    @inject(PluginStart('agentBuilder'))
    @optional()
    private readonly agentBuilder?: AgentBuilderPluginStart,
    @inject(PluginStart('searchInferenceEndpoints'))
    @optional()
    private readonly endpoints?: InferenceManagementPluginStart
  ) {}

  /** Saves all accepted inputs before the generator advances its checkpoint. */
  public async enqueue(signals: DetectionSignal[]): Promise<void> {
    await this.queue.enqueueMany(signals);
  }

  public async run({
    now,
    abortSignal,
    coveredWindows,
    triager,
  }: {
    now: number;
    abortSignal: AbortSignal;
    coveredWindows: ReadonlyMap<string, CoveredWindow>;
    triager: ScheduledTriageResult['triager'];
  }): Promise<ScheduledTriageResult> {
    const { runId, spaceId } = this.runContext;
    const scanStart = Date.now();
    const previousScan = await this.state.readTriageQueueScanStart(spaceId);
    // Reconcile unrefreshed revisions from a preceding tick before opening any new work.
    const refreshed = await this.esClient.indices.refresh({
      index: triageQueueDataStream.name,
      ignore_unavailable: true,
    });
    if ((refreshed._shards?.failed ?? 0) > 0) {
      throw new Error('Could not refresh the triage queue before recovering decisions');
    }
    // A signal published in this tick is not searchable yet, so later baseline reads of the same
    // series overlay these instead.
    const publishedInTick = new Map<string, Map<number, DetectionSignal>>();
    const detectionSignals: Pick<DetectionSignalStore, 'publish'> = {
      publish: async (params) => {
        const { detectionSignal } = params;
        await this.signals.publish(params);
        const series = publishedInTick.get(detectionSignal.group_hash) ?? new Map();
        series.set(detectionSignal.data.bucket_start, detectionSignal);
        publishedInTick.set(detectionSignal.group_hash, series);
      },
    };
    const counts = await publishTriageQueue({
      spaceId,
      runId,
      abortSignal,
      queue: this.queue,
      events: this.events,
      detectionSignals,
      activity: this.activity,
      addedSince: previousScan === undefined ? undefined : previousScan - QUEUE_SCAN_OVERLAP_MS,
      prepare: () => this.prepare({ now, abortSignal, coveredWindows, triager, publishedInTick }),
    });
    if (!abortSignal.aborted) {
      await this.state.advanceTriageQueueScanStart(spaceId, scanStart);
    }
    return { ...counts, triager };
  }

  private async prepare({
    now,
    abortSignal,
    coveredWindows,
    triager: triagerCounts,
    publishedInTick,
  }: {
    now: number;
    abortSignal: AbortSignal;
    coveredWindows: ReadonlyMap<string, CoveredWindow>;
    triager: ScheduledTriageResult['triager'];
    publishedInTick: ReadonlyMap<string, ReadonlyMap<number, DetectionSignal>>;
  }) {
    const { spaceId } = this.runContext;
    const settings = createTriagerSettings(this.config.get<NightshiftDetectionConfig>().triager);
    const values = settings.get(spaceId);
    const from = new Date(now).setUTCHours(0, 0, 0, 0);
    const loadedEvents = await this.events.read({ spaceId, series: [] });
    const workingSet = new Map(loadedEvents.map((stored) => [stored.event.event_id, stored]));
    const opened = await this.events.countOpenedSince(spaceId, from);
    const dependencyMap = memoizeDependencyMap(this.topology);
    const budget = createTriagerBudget({
      settings: values,
      callsToday: 0,
    });
    let currentSignal: DetectionSignal | undefined;
    let currentTopology: CaseTopology | undefined;
    const triagerDeps = await this.createTriagerDeps({
      mode: values.mode,
      spaceId,
      abortSignal,
      getBatchData: ([entry]) => {
        if (!entry || !currentSignal || entry.candidate.caseId !== currentSignal.group_hash) {
          throw new Error('Missing reading for the scheduled triage case');
        }
        const ref = toSignalRef(currentSignal);
        return {
          cases: [
            {
              detection_id: ref.caseId,
              source_id: ref.source_id,
              case: {
                ...entry.triagerCase,
                ...(currentTopology && { topology: currentTopology }),
              },
            },
          ],
          plan: {
            signals: [{ ...ref, fromQueue: true }],
            memberSignals: getMemberSignalRefs(entry.triagerCase, (eventId, groupHash) => {
              const member = workingSet
                .get(eventId)
                ?.event.members.find((entryMember) => entryMember.group_hash === groupHash);
              return member && toMemberEvidenceRef(member);
            }),
          },
        };
      },
    });

    const resolve = createSignalTriageResolver(spaceId, {
      ...triagerDeps,
      settings,
      budget,
      reserveCall: async () =>
        !abortSignal.aborted &&
        this.state.reserveTriagerCall({
          spaceId,
          now: Date.now(),
          limit: Math.floor(values.maxCallsPerDay),
        }),
      breaker: createCircuitBreaker(),
      activity: this.activity,
      logger: this.logger,
      now: Date.now,
    });
    const loadedSeries = new Set<string>();
    const accept = (event: StoredEvent) => workingSet.set(event.event.event_id, event);
    return {
      accept,
      decide: async ({
        queue_id: readingId,
        signal: reading,
      }: QueueEntry): Promise<TriagePublication> => {
        if (reading.status !== 'breached') {
          return { triage: { comparison: 'not_compared' } };
        }
        const { group_hash: groupHash, data } = reading;
        if (!loadedSeries.has(groupHash)) {
          const stored = await this.events.read({
            spaceId,
            series: [groupHash],
            includeOpen: false,
          });
          for (const historical of stored) {
            if (!workingSet.has(historical.event.event_id)) {
              accept(historical);
            }
          }
          loadedSeries.add(groupHash);
        }
        const ordered = [...workingSet.values()].sort(
          (a, b) => latestMemberTime(b) - latestMemberTime(a)
        );
        const events = ordered.map(({ event }) => event);
        const openEvents = events.filter(isOpenEvent).map(toJoinEvent);
        const [nodes, baselineInputs] = await Promise.all([
          resolveNodes({ signals: [reading], dependencyMap, logger: this.logger }),
          data.compare_with_normal
            ? readBaselineInputs({
                signal: reading,
                spaceId,
                store: this.signals,
                esClient: this.esClient,
                abortSignal,
                coveredWindow: coveredWindows.get(data.strategy),
                publishedInTick: publishedInTick.get(groupHash)?.values(),
              })
            : { history: [], evaluatedMinutes: [] },
        ]);
        const dependencies = await readJoinDependencies({
          map: dependencyMap,
          signal: toJoinSignal(reading, nodes),
          openEvents,
        });
        const decision = decideSignalTriage({
          signal: reading,
          baseline: {
            ...baselineInputs,
            excludeWindows: events.flatMap((event) => getEventBaselineWindows(event, groupHash)),
          },
          events,
          openEvents,
          nodes,
          dependencies,
        });
        if (dependencies && decision.activity.some(({ step }) => step === 'join')) {
          this.activity.record({
            step: 'join',
            action: 'topology_coverage',
            message: `Join scoring read ${dependencies.coverage} topology coverage.`,
            strategy: data.strategy,
            signal_group_hash: groupHash,
            ...(dependencies.reason && { notes: [dependencies.reason] }),
          });
        }
        const cap = this.strategies.get(data.strategy)?.descriptor.daily_new_event_cap ?? 0;
        currentSignal = reading;
        currentTopology = dependencies
          ? buildCaseTopology({ signal: toJoinSignal(reading, nodes), openEvents, dependencies })
          : undefined;
        let result: Awaited<ReturnType<typeof resolve>>;
        try {
          result = await resolve({
            signal: reading,
            decision,
            caseId: groupHash,
            events: new Map(events.map((event) => [event.event_id, toCaseEvent(event)])),
            reserveNewEvent: () => {
              const count = opened.get(data.strategy) ?? 0;
              if (count >= cap) {
                return undefined;
              }
              opened.set(data.strategy, count + 1);
              return createHash('sha256')
                .update(JSON.stringify([spaceId, readingId]))
                .digest('hex');
            },
          });
        } finally {
          currentSignal = undefined;
          currentTopology = undefined;
          triagerCounts.calls = budget.callsMade;
        }
        if (result.triagerResult?.template && result.triagerResult.reason !== 'mode') {
          triagerCounts.template_fallbacks++;
        }
        if (result.kind === 'skip') {
          return {};
        }
        if (result.kind === 'dismissal_pending') {
          return {
            triage: {
              comparison: result.baseline.comparison,
              outcome: 'deferred',
              outcome_reason: 'dismissal_pending',
            },
          };
        }
        const { triage } = result;
        const current = triage.event_id ? workingSet.get(triage.event_id) : undefined;
        const event = applyTriageOutcome({
          signal: reading,
          triage,
          threshold: result.baseline.threshold,
          nodes: nodes.get(groupHash) ?? [],
          triagerResult: result.triagerResult,
          current: current?.event,
          memberPatch: result.memberPatch,
          readingId,
          now,
        });
        return { triage, event, version: current?.version };
      },
    };
  }

  private async createTriagerDeps({
    mode,
    spaceId,
    abortSignal,
    getBatchData,
  }: {
    mode: TriagerMode;
    spaceId: string;
    abortSignal: AbortSignal;
    getBatchData: CreateTriagerAgentRunnerParams['getBatchData'];
  }): Promise<Pick<RunTriagerDeps, 'triager' | 'triagerUnavailableNote'>> {
    const { accountId } = this.runContext;
    const { agentBuilder, request } = this;
    if (mode !== 'triager' || !agentBuilder || !accountId || abortSignal.aborted) {
      return {};
    }
    try {
      const { has_all_requested: allowed } = await this.dataClient.security.hasPrivileges({
        application: [
          {
            application: 'kibana-.kibana',
            resources: [`space:${spaceId}`],
            privileges: [`api:${AGENT_BUILDER_INVOKE_BOUND_AGENTS_PRIVILEGE}`],
          },
        ],
      });
      if (!allowed) {
        return {
          triagerUnavailableNote:
            'The detection account cannot invoke the bound triager in this space.',
        };
      }
    } catch (error) {
      this.logger.warn(`Could not check the bound triager privilege: ${getErrorMessage(error)}`);
      return { triagerUnavailableNote: 'Could not verify access to the bound triager.' };
    }
    return {
      triager: {
        runner: createTriagerAgentRunner({
          agentBuilder,
          request,
          expectedServiceAccountId: accountId,
          abortSignal,
          logger: this.logger,
          resolveConnectorId: () =>
            resolveNightshiftModelForRequest({
              request,
              inference: this.inference,
              searchInferenceEndpoints: this.endpoints,
              savedObjects: this.savedObjects,
              uiSettings: this.uiSettings,
              step: 'detectionTriager',
            }),
          getBatchData,
        }),
        ensureAgent: async () => {
          const registry = await agentBuilder.agents.getRegistry({ request });
          const agent = await registry.get(NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID);
          if (agent.service_account_id !== accountId) {
            throw new Error('The detection triager is not bound to the space’s detection account');
          }
        },
      },
    };
  }
}
