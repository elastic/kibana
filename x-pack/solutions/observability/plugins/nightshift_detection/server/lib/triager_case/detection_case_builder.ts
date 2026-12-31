/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable, optional } from 'inversify';
import { isEqual } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import type { CoreStart as CoreStartContract, KibanaRequest, Logger } from '@kbn/core/server';
import { Logger as CoreLogger, PluginSetup } from '@kbn/core-di';
import { CoreStart } from '@kbn/core-di-server';
import type { CPSServerSetup } from '@kbn/cps/server';
import type { IDependencyMap } from '../../../common/dependency_map';
import type { CaseDetection } from '../../../common/detection_case';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { JoinCandidate, JoinEvent } from '../../../common/join_candidates';
import { MINUTE_MS } from '../../../common/time';
import type { ActivityLog } from '../activity/activity_log';
import { DependencyMap } from '../dependency_map/tokens';
import { memoizeDependencyMap } from '../dependency_map/memoize_dependency_map';
import { AccountScope } from '../engine/account_scope';
import type { AccountScopeContainer } from '../engine/account_scope';
import { KnowledgeIndicators, Sources } from '../engine/tokens';
import { EvidencePlanMismatchError } from '../errors/evidence_plan_mismatch_error';
import { EngineHttpError } from '../errors/engine_http_error';
import { getErrorMessage } from '../errors/get_error_message';
import { TRIAGER_BATCH_MAX } from '../../../common/detection_triager_answer';
import {
  getDetectionCaseForbiddenMessage,
  getDetectionNotMappedMessage,
  getInvalidBatchMessage,
} from '../error_messages';
import { DetectionAccountService } from '../service_account/detection_account';
import { DetectionSignalStore } from '../signals/signal_store';
import { wrapReading } from '../signals/wrap_reading';
import { getSeriesKey } from '../strategies/series_key';
import { detectionsToSignals } from '../triage/detections_to_signals';
import { JOIN_DECISION_SETTINGS } from '../triage/joins/constants';
import { decideJoin } from '../triage/joins/decide_join';
import { getNodes } from '../triage/joins/get_nodes';
import { readJoinDependencies } from '../triage/joins/read_join_dependencies';
import { resolveNodes } from '../triage/joins/resolve_nodes';
import type { NodesByGroup } from '../triage/joins/resolve_nodes';
import { scoreJoinCandidates } from '../triage/joins/score_join_candidates';
import { toJoinMember, toJoinSignal } from '../triage/joins/to_join_inputs';
import { TriageQueue } from '../triage/triage_queue_store';
import { groundBatchEvidence } from './ground_batch_evidence';
import type { GroundingCase } from './ground_batch_evidence';
import { buildCase } from './build_case';
import { buildCaseTopology } from './case_topology';
import type { CaseTopology } from './case_topology';
import type {
  CaseCandidate,
  CaseEvent,
  CaseEvidence,
  EvidenceLocation,
  TriagerCase,
  PlannedEvidence,
} from './triager_case_types';

/** What the triager's case attachment holds. */
export interface DetectionCaseData {
  /** The Nightshift source the detection came from; `lookup_service_topology` reads its map. */
  source_id?: string;
  detection_id: string;
  case: TriagerCase & { topology?: CaseTopology };
}

export interface SignalEvidenceRef {
  caseId: string;
  strategy: string;
  strategyVersion: number;
  fingerprint: string;
  source_id?: string;
  bucketStart: number;
  fromQueue?: true;
}

/**
 * What a batch run's case attachment holds: up to `TRIAGER_BATCH_MAX` cases, oldest signal first.
 * Evidence ids repeat from case to case, so everything that reads a case addresses it by
 * `detection_id`, and a `detection_id` appears once.
 */
export interface DetectionBatchData {
  cases: DetectionCaseData[];
  /** Inputs for rechecking plans against the current space on attachment read. */
  plan?:
    | { detections: CaseDetection[]; asOf: number }
    | { signals: SignalEvidenceRef[]; memberSignals?: SignalEvidenceRef[] };
  /** The detections that map to no signal, so have no case, with why. Absent when all mapped. */
  unmapped?: UnmappedCase[];
}

/** The longest `reason` an unmapped detection keeps; the attachment's schema bounds it the same. */
export const UNMAPPED_REASON_MAX_LENGTH = 1_024;

/** A detection of the batch that got no case. */
export interface UnmappedCase {
  detection_id: string;
  reason: string;
}

/** The relations that chain: the others do not say that one signal's service calls the other's. */
const LINKING_RELATIONS: ReadonlySet<JoinCandidate['relation']> = new Set([
  'same_entity',
  'ki_edge',
]);

const DISCARD_ACTIVITY: ActivityLog = { record: () => {}, flush: async () => {} };

type Neighborhood = Awaited<ReturnType<IDependencyMap['neighborhoodOf']>>;

/** A detection with the signal it maps to. */
interface MappedDetection {
  detection: CaseDetection;
  signal: DetectionSignal;
}

/** A mapped detection with the earlier cases of its batch that join scoring offers it. */
interface PlannedCase extends MappedDetection {
  topology?: CaseTopology;
  candidates: CaseCandidate[];
  /** Ranked candidates and linked offers that are not shown. */
  omittedCandidates: number;
}

/** An earlier signal of the batch, read by join scoring as an open event of one member. */
const toStandInEvent = (
  { detection, signal }: MappedDetection,
  nodes: NodesByGroup
): JoinEvent => ({
  event_id: detection.detection_id,
  created_at: signal.data.bucket_end,
  members: [toJoinMember(signal, nodes)],
});

/** The same signal as the event the triager reads: its title and description, and itself as its one member. */
const toStandInCaseEvent = ({ detection, signal }: MappedDetection): CaseEvent => {
  const { data, group_hash: groupHash } = signal;
  const { ki_id: kiId } = data.details;
  return {
    id: detection.detection_id,
    title: data.title,
    summary: data.description,
    status: 'open',
    members: [
      {
        group_hash: groupHash,
        title: data.title,
        evidence_esql: data.evidence_esql,
        source_id: detection.source_id,
        entity: data.entity,
        strategy: data.strategy,
        unit: data.unit,
        importance: data.importance,
        ...(typeof kiId === 'string' ? { ki_id: kiId } : {}),
      },
    ],
  };
};

const toCaseCandidate = ({
  candidate,
  earlier,
}: {
  candidate: JoinCandidate;
  earlier: MappedDetection[];
}): CaseCandidate | undefined => {
  const mate = earlier.find(({ detection }) => detection.detection_id === candidate.event_id);
  if (!mate) {
    return undefined;
  }
  const { event_id: _eventId, ...scored } = candidate;
  return { ...scored, event: toStandInCaseEvent(mate) };
};

/**
 * The earlier signals each signal reaches through others of the batch, nearest first. A signal joins
 * only earlier ones, so when both ends of a failing path come before its middle, neither end is
 * related to the other yet. The path may have any length, but every step is a relation join scoring
 * found between two signals: a service with no signal of its own links nothing.
 */
const getLinkedCandidates = ({
  ordered,
  scored,
  nodes,
}: {
  ordered: MappedDetection[];
  scored: ReadonlyArray<readonly JoinCandidate[]>;
  nodes: NodesByGroup;
}): CaseCandidate[][] => {
  const indexById = new Map(ordered.map(({ detection }, index) => [detection.detection_id, index]));
  const neighbours = ordered.map(() => new Set<number>());
  scored.forEach((candidates, index) => {
    for (const { event_id: eventId, relation } of candidates) {
      const mate = indexById.get(eventId);
      if (mate !== undefined && LINKING_RELATIONS.has(relation)) {
        neighbours[index].add(mate);
        neighbours[mate].add(index);
      }
    }
  });

  return ordered.map(({ signal }, start) => {
    const paths = new Map<number, number[]>([[start, []]]);
    // A `Map` visits the entries added while it is iterated, which makes this breadth-first.
    for (const [index, between] of paths) {
      for (const next of neighbours[index]) {
        if (!paths.has(next)) {
          paths.set(next, index === start ? [] : [...between, index]);
        }
      }
    }
    return [...paths]
      .filter(([index, between]) => index < start && between.length > 0)
      .map(([index, between]) => {
        const via = between
          .map((step) => getNodes(toJoinSignal(ordered[step].signal, nodes)).join(', '))
          .join(' > ');
        const ids = between.map((step) => ordered[step].detection.detection_id).join(', ');
        // Unlike a scored candidate, a linked offer has no age limit: each step passes its own
        // window, so the total can exceed `max_event_age_minutes`.
        const gap = signal.data.bucket_end - ordered[index].signal.data.bucket_end;
        return {
          relation: 'linked_signals' as const,
          via,
          minutes_apart: Math.floor(gap / MINUTE_MS),
          score: 0,
          reasons: [`Connected through other signals of this batch: ${ids}.`],
          event: toStandInCaseEvent(ordered[index]),
        };
      });
  });
};

/**
 * Mark repeated queries across the batch; evidence ids and citations remain case-local. An item
 * planned with a series repeats only an item with the same series, so its series is still read; an
 * item without one may repeat an item with one, whose read holds the same lines.
 */
const markSharedEvidence = (cases: DetectionCaseData[]): DetectionCaseData[] => {
  const firstByKey = new Map<string, EvidenceLocation>();
  return cases.map((detectionCase) => ({
    ...detectionCase,
    case: {
      ...detectionCase.case,
      evidence: detectionCase.case.evidence.map((item) => {
        const key =
          item.series || item.history
            ? JSON.stringify([item.query, item.series, item.history])
            : item.query;
        const first = firstByKey.get(key);
        if (first) {
          return { ...item, same_as: first };
        }
        const location = { detection_id: detectionCase.detection_id, evidence_id: item.id };
        firstByKey.set(key, location);
        if (!firstByKey.has(item.query)) firstByKey.set(item.query, location);
        return item;
      }),
    },
  }));
};

const matchesTrustedEvidence = (item: PlannedEvidence, expectedEvidence: CaseEvidence) =>
  item.id === expectedEvidence.id &&
  item.query === expectedEvidence.query &&
  isEqual(item.series, expectedEvidence.series) &&
  isEqual(item.history, expectedEvidence.history);

/**
 * Builds the triager's cases for a batch of detections and answers their dependency lookups, for a caller
 * that holds the Nightshift manage privilege in the space. The space's knowledge indicators and
 * dependency map are read as its detection service account, as the engine reads them. A case plans
 * its evidence queries and runs none, so it never holds data the caller can't read.
 */
@injectable()
export class DetectionCaseBuilder {
  constructor(
    @inject(DetectionAccountService) private readonly account: DetectionAccountService,
    @inject(AccountScope) private readonly accountScope: AccountScope,
    @inject(PluginSetup<CPSServerSetup>('cps'))
    @optional()
    private readonly cps: CPSServerSetup | undefined,
    @inject(CoreLogger) private readonly logger: Logger,
    @inject(CoreStart('elasticsearch'))
    private readonly elasticsearch: CoreStartContract['elasticsearch']
  ) {}

  /** Read only for the current viewer, outside the service account and the stored attachment. */
  public async groundBatch({
    request,
    spaceId,
    cases,
    plan,
  }: {
    request: KibanaRequest;
    spaceId: string;
    cases: GroundingCase[];
    plan?: DetectionBatchData['plan'];
  }): ReturnType<typeof groundBatchEvidence> {
    if (!plan) {
      await this.assertAccess(request, spaceId);
      return new Map();
    }
    try {
      return await groundBatchEvidence({
        cases,
        esClient: this.elasticsearch.client.asScoped(request).asCurrentUser,
        logger: this.logger,
        verify: () => this.verifyPlan({ request, spaceId, cases, plan }),
      });
    } catch (error) {
      // The viewer sees one generic message; log the reason.
      this.logger.warn(`Detection batch grounding failed: ${getErrorMessage(error)}`);
      throw error;
    }
  }

  private async verifyPlan({
    request,
    spaceId,
    cases,
    plan,
  }: {
    request: KibanaRequest;
    spaceId: string;
    cases: GroundingCase[];
    plan: NonNullable<DetectionBatchData['plan']>;
  }): Promise<void> {
    const { expected, memberQueries } = await this.asAccount({
      request,
      spaceId,
      fn: async (scope) => {
        if ('signals' in plan) {
          const store = scope.get(DetectionSignalStore);
          const readEvidence = async (ref: SignalEvidenceRef) => {
            const { caseId, strategy, strategyVersion, bucketStart } = ref;
            if (ref.fromQueue) {
              const signal = await scope.get(TriageQueue).readSignal(caseId, bucketStart);
              if (signal) {
                if (
                  signal.data.strategy !== strategy ||
                  signal.data.strategy_version !== strategyVersion ||
                  signal.data.fingerprint !== ref.fingerprint ||
                  signal.data.source_id !== ref.source_id
                ) {
                  throw new EvidencePlanMismatchError();
                }
                return [caseId, buildCase({ kind: 'new_event', signal }).case.evidence[0]] as const;
              }
            }
            const readings = await store.readHistory({
              spaceId,
              strategy,
              strategyVersion,
              series: [ref],
              from: bucketStart,
              to: bucketStart + 1,
            });
            const reading = readings.get(getSeriesKey(ref))?.[0];
            if (!reading) throw new EvidencePlanMismatchError();
            const wrapped = wrapReading({
              reading,
              spaceId,
              strategyId: strategy,
              strategyVersion,
              scheduledMinute: reading.bucket_end,
            });
            if (wrapped.dropped || wrapped.signal.group_hash !== caseId)
              throw new EvidencePlanMismatchError();
            return [
              caseId,
              buildCase({ kind: 'new_event', signal: wrapped.signal }).case.evidence[0],
            ] as const;
          };
          const [inputs, members] = await Promise.all([
            Promise.all(plan.signals.map(readEvidence)),
            Promise.all((plan.memberSignals ?? []).map(readEvidence)),
          ]);
          return {
            expected: new Map(inputs),
            memberQueries: new Set(members.map(([, evidence]) => evidence.query)),
          };
        }
        // Recompile from the current rules and the original clock, without topology lookups.
        const { mapped } = await this.mapDetections({ scope, spaceId, ...plan });
        return {
          expected: new Map(
            mapped.map(({ detection, signal }) => [
              detection.detection_id,
              buildCase({ kind: 'new_event', signal }).case.evidence[0],
            ])
          ),
          memberQueries: new Set<string>(),
        };
      },
    });
    const earlier = new Map<string, CaseEvidence>();
    // A member is an earlier signal. A shared signal also needs the same baselines.
    const matchesOriginal = (item: PlannedEvidence) => {
      if (!item.same_as) return false;
      const original = earlier.get(item.same_as.detection_id);
      return (
        original &&
        original.id === item.same_as.evidence_id &&
        original.query === item.query &&
        (!item.series || isEqual(item.series, original.series)) &&
        (!item.history || isEqual(item.history, original.history))
      );
    };
    for (const {
      detection_id: id,
      case: { evidence },
    } of cases) {
      const [own, ...members] = evidence;
      const trusted = expected.get(id);
      if (!trusted || !own) throw new EvidencePlanMismatchError();
      if (
        !matchesTrustedEvidence(own, trusted) ||
        (own.same_as && !matchesOriginal(own)) ||
        members.some(
          (item) =>
            item.series ||
            item.history ||
            (item.same_as
              ? !matchesOriginal(item)
              : item.query === undefined || !memberQueries.has(item.query))
        )
      ) {
        throw new EvidencePlanMismatchError();
      }
      if (!own.same_as) earlier.set(id, trusted);
    }
  }

  /**
   * The cases of up to `TRIAGER_BATCH_MAX` detections, oldest signal first. A case whose signal
   * join scoring relates to an earlier signal of the batch is a `join` case: each such signal is
   * a candidate event of one member, ranked and limited by the same join decision the engine uses.
   * Without a linking candidate, signals reached through others are offered too, the nearest in a
   * reserved place.
   * Its candidate's event id is that case's `detection_id`. Rejects a duplicate `detection_id` and
   * more than the cap before any query runs. A detection that maps to no signal gets no case and
   * is listed in `unmapped` with its reason, so one bad detection does not cost the others;
   * rejects only when none maps.
   */
  public async buildBatch({
    request,
    spaceId,
    detections,
  }: {
    request: KibanaRequest;
    spaceId: string;
    detections: CaseDetection[];
  }): Promise<DetectionBatchData> {
    if (detections.length === 0 || detections.length > TRIAGER_BATCH_MAX) {
      throw new EngineHttpError(
        getInvalidBatchMessage({
          reason: `a batch holds 1 to ${TRIAGER_BATCH_MAX} detections, not ${detections.length}`,
        }),
        400
      );
    }
    const ids = detections.map(({ detection_id: id }) => id);
    const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
    if (duplicate !== undefined) {
      throw new EngineHttpError(
        getInvalidBatchMessage({ reason: `detection [${duplicate}] appears twice` }),
        400
      );
    }

    const asOf = Date.now();
    const { planned, unmapped } = await this.asAccount({
      request,
      spaceId,
      fn: (scope) => this.planBatch({ scope, spaceId, detections, asOf }),
    });
    if (unmapped.length > 0) {
      this.logger.warn(
        `Detection case batch skipped ${unmapped.length} unmapped detection(s): ${unmapped
          .map(({ detection_id: id, reason }) => `${id} (${reason})`)
          .join(', ')}`
      );
    }
    const cases = markSharedEvidence(planned.map((plan) => this.toCase(plan)));
    return { cases, plan: { detections, asOf }, ...(unmapped.length ? { unmapped } : {}) };
  }

  /** The dependency map around a name in a source's map, as `lookup_service_topology` returns it. */
  public async neighborhoodOf({
    request,
    spaceId,
    sourceId,
    service,
    depth,
  }: {
    request: KibanaRequest;
    spaceId: string;
    sourceId: string;
    service: string;
    depth: number;
  }): Promise<Neighborhood> {
    return this.asAccount({
      request,
      spaceId,
      activityLog: DISCARD_ACTIVITY,
      fn: (scope) =>
        memoizeDependencyMap(scope.get(DependencyMap)).neighborhoodOf({
          service,
          sourceId,
          depth,
        }),
    });
  }

  /**
   * What a query reads a source from: its view, and whether queries reach every linked project.
   * Undefined when the space has no such source.
   */
  public async viewOf({
    request,
    spaceId,
    sourceId,
  }: {
    request: KibanaRequest;
    spaceId: string;
    sourceId: string;
  }): Promise<{ view_name: string; cps_enabled: boolean } | undefined> {
    const sources = await this.asAccount({
      request,
      spaceId,
      fn: (scope) => scope.get(Sources).list({ enabledOnly: false }),
    });
    const source = sources.find(({ id }) => id === sourceId);
    return (
      source && { view_name: source.view_name, cps_enabled: this.cps?.getCpsEnabled() ?? false }
    );
  }

  /**
   * The detections that map to a signal, in the detections' order, and those that do not, with
   * why.
   */
  private async mapDetections({
    scope,
    spaceId,
    detections,
    asOf,
  }: {
    scope: AccountScopeContainer;
    spaceId: string;
    detections: CaseDetection[];
    asOf: number;
  }): Promise<{ mapped: MappedDetection[]; unmapped: UnmappedCase[] }> {
    const knowledge = scope.get(KnowledgeIndicators);
    const sourceIds = [...new Set(detections.map(({ source_id: sourceId }) => sourceId))];
    const [knowledgeIndicators, features] = await Promise.all([
      knowledge.listQueries({ sourceIds }),
      knowledge.listFeatures({ sourceIds, types: ['entity'] }),
    ]);
    const { signals, unmapped, seriesOmitted } = detectionsToSignals({
      detections,
      knowledgeIndicators,
      features,
      spaceId,
      cpsEnabled: this.cps?.getCpsEnabled() ?? false,
      asOf,
    });
    if (seriesOmitted.length > 0) {
      this.logger.debug(
        `Detections mapped without a count series, so their cases show no level before the change: ${seriesOmitted.join(', ')}`
      );
    }
    const skipped = unmapped.map(({ detection_id: detectionId, reason, note }): UnmappedCase => ({
      detection_id: detectionId,
      reason: (note ?? reason ?? 'unmapped').slice(0, UNMAPPED_REASON_MAX_LENGTH),
    }));
    // The signals keep the order of the detections that mapped, ids being unique in a batch.
    const skippedIds = new Set(skipped.map(({ detection_id: id }) => id));
    const mappedDetections = detections.filter(({ detection_id: id }) => !skippedIds.has(id));
    return {
      mapped: mappedDetections.map((detection, index) => ({ detection, signal: signals[index] })),
      unmapped: skipped,
    };
  }

  /**
   * Orders the batch by signal time and offers each signal the earlier ones as open events: the
   * engine's join scoring ranks them, and its join decision picks the few the triager is shown.
   */
  private async planBatch({
    scope,
    spaceId,
    detections,
    asOf,
  }: {
    scope: AccountScopeContainer;
    spaceId: string;
    detections: CaseDetection[];
    asOf: number;
  }): Promise<{ planned: PlannedCase[]; unmapped: UnmappedCase[] }> {
    const { mapped, unmapped } = await this.mapDetections({ scope, spaceId, detections, asOf });
    const [firstSkipped] = unmapped;
    if (firstSkipped && mapped.length === 0) {
      throw new EngineHttpError(
        getDetectionNotMappedMessage({
          detectionId: firstSkipped.detection_id,
          reason: firstSkipped.reason,
        }),
        400
      );
    }
    const ordered = [...mapped].sort(
      (a, b) =>
        a.signal.data.bucket_end - b.signal.data.bucket_end ||
        a.detection.detection_id.localeCompare(b.detection.detection_id)
    );
    const dependencyMap = memoizeDependencyMap(scope.get(DependencyMap));
    const nodes = await resolveNodes({
      signals: ordered.map(({ signal }) => signal),
      dependencyMap,
      logger: this.logger,
    });

    const scored = await Promise.all(
      ordered.map(async (entry, index) => {
        const earlier = ordered.slice(0, index);
        const signal = toJoinSignal(entry.signal, nodes);
        const openEvents = earlier.map((mate) => toStandInEvent(mate, nodes));
        const dependencies = await readJoinDependencies({ map: dependencyMap, signal, openEvents });
        const topology = dependencies && buildCaseTopology({ signal, openEvents, dependencies });
        const { candidates } = scoreJoinCandidates({ signal, openEvents, dependencies });
        return { entry, earlier, topology, candidates };
      })
    );

    const linked = getLinkedCandidates({
      ordered,
      scored: scored.map(({ candidates }) => candidates),
      nodes,
    });
    const planned = scored.map(({ entry, earlier, topology, candidates }, index): PlannedCase => {
      const decision = decideJoin({ candidates });
      // `decideJoin` joins on its own only when acceptance is on, which the engine decides; this
      // case still needs a judgment, so the accepted candidate is the one it is shown.
      let ranked: JoinCandidate[] = [];
      if (decision.decision === 'join') {
        ranked = [decision.candidate];
      } else if (decision.decision === 'ask') {
        ranked = decision.candidates;
      }
      const direct = ranked.flatMap((candidate) => toCaseCandidate({ candidate, earlier }) ?? []);

      // A linking relation already places the signal on its path. A weaker one may not, so the
      // signals reached through others are offered too, with one place kept for the nearest.
      const { max_ask_candidates: maxShown } = JOIN_DECISION_SETTINGS;
      // Only a candidate that keeps its place is left out of the offers: one the shortlist cut can
      // still be on the path.
      const held = direct.slice(0, maxShown - 1);
      const heldIds = new Set(held.map(({ event }) => event.id));
      const offers = candidates.some(({ relation }) => LINKING_RELATIONS.has(relation))
        ? []
        : linked[index].filter(({ event }) => !heldIds.has(event.id));
      const shownDirect = offers.length > 0 ? held : direct;
      const shown = [...shownDirect, ...offers.slice(0, maxShown - shownDirect.length)];
      const proposedIds = new Set([
        ...candidates.map(({ event_id: eventId }) => eventId),
        ...offers.map(({ event }) => event.id),
      ]);
      return {
        ...entry,
        topology,
        candidates: shown,
        omittedCandidates: proposedIds.size - shown.length,
      };
    });
    return { planned, unmapped };
  }

  /** The case of one mapped detection: its evidence is planned, not read. */
  private toCase({
    detection,
    signal,
    topology,
    candidates,
    omittedCandidates,
  }: PlannedCase): DetectionCaseData {
    const { case: triagerCase } =
      candidates.length > 0
        ? buildCase({
            kind: 'join',
            signal,
            candidates,
            omittedCandidates,
            keepOwnSeries: true,
          })
        : buildCase({ kind: 'new_event', signal });

    return {
      source_id: detection.source_id,
      detection_id: detection.detection_id,
      case: topology ? { ...triagerCase, topology } : triagerCase,
    };
  }

  private async assertAccess(request: KibanaRequest, spaceId: string): Promise<void> {
    if (!(await this.account.canManageNightshift({ request, spaceId }))) {
      throw new EngineHttpError(getDetectionCaseForbiddenMessage(), 403);
    }
    await this.account.assertServiceAccountActsForSpace({ request, spaceId });
  }

  private async asAccount<T>({
    request,
    spaceId,
    fn,
    activityLog,
  }: {
    request: KibanaRequest;
    spaceId: string;
    fn: (scope: AccountScopeContainer) => Promise<T>;
    activityLog?: ActivityLog;
  }): Promise<T> {
    await this.assertAccess(request, spaceId);
    return this.account.asDetectionEngineAccount({
      request,
      spaceId,
      fn: (accountRequest) =>
        this.accountScope.run({ accountRequest, spaceId, runId: uuidv4(), activityLog, fn }),
    });
  }
}
