/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable, optional } from 'inversify';
import { v4 as uuidv4 } from 'uuid';
import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import { Logger as CoreLogger, PluginSetup } from '@kbn/core-di';
import { CoreStart as CoreStartToken } from '@kbn/core-di-server';
import type { CPSServerSetup } from '@kbn/cps/server';
import type { IDependencyMap } from '../../../common/dependency_map';
import type { CaseDetection } from '../../../common/detection_case';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { JoinCandidate, JoinEvent } from '../../../common/join_candidates';
import { DependencyMap } from '../dependency_map/tokens';
import { memoizeDependencyMap } from '../dependency_map/memoize_dependency_map';
import { AccountScope } from '../engine/account_scope';
import type { AccountScopeContainer } from '../engine/account_scope';
import { KnowledgeIndicators, Sources } from '../engine/tokens';
import { EngineHttpError } from '../errors/engine_http_error';
import { TRIAGER_BATCH_MAX } from '../../../common/detection_triager_answer';
import {
  getDetectionCaseForbiddenMessage,
  getDetectionNotMappedMessage,
  getInvalidBatchMessage,
} from '../error_messages';
import { DetectionAccountService } from '../service_account/detection_account';
import { detectionsToSignals } from '../triage/detections_to_signals';
import { decideJoin } from '../triage/joins/decide_join';
import { readJoinDependencies } from '../triage/joins/read_join_dependencies';
import { resolveNodes } from '../triage/joins/resolve_nodes';
import type { NodesByGroup } from '../triage/joins/resolve_nodes';
import { scoreJoinCandidates } from '../triage/joins/score_join_candidates';
import { toJoinMember, toJoinSignal } from '../triage/joins/to_join_inputs';
import { buildCase } from './build_case';
import { createEvidenceReader } from './evidence_reader';
import type { EvidenceReader } from './evidence_reader';
import type { EvidenceRow } from './evidence_types';
import type { CaseCandidate, CaseEvent, JudgeCase } from './judge_case_types';

/** What the triager's case attachment holds. */
export interface DetectionCaseData {
  /** The Nightshift source the detection came from; `lookup_service_topology` reads its map. */
  source_id: string;
  detection_id: string;
  case: JudgeCase;
  /** The rows of each `found` evidence item, by evidence id: what `detection_read_case_evidence` returns. */
  rows: Record<string, EvidenceRow[]>;
}

/**
 * What a batch run's case attachment holds: up to `TRIAGER_BATCH_MAX` cases, oldest signal first.
 * Evidence ids repeat from case to case, so everything that reads a case addresses it by
 * `detection_id`, and a `detection_id` appears once.
 */
export interface DetectionBatchData {
  cases: DetectionCaseData[];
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

type Neighborhood = Awaited<ReturnType<IDependencyMap['neighborhoodOf']>>;

/** A detection with the signal it maps to. */
interface MappedDetection {
  detection: CaseDetection;
  signal: DetectionSignal;
}

/** A mapped detection with the earlier cases of its batch that join scoring offers it. */
interface PlannedCase extends MappedDetection {
  candidates: CaseCandidate[];
  /** Ranked candidates the join decision left out of the case. */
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

/** The same signal as the event the judge reads: its title and description, and itself as its one member. */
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
 * Builds the triager's cases for a batch of detections and answers their dependency lookups, for a caller
 * that holds the Nightshift manage privilege in the space. The space's knowledge indicators and
 * dependency map are read as its detection service account, as the engine reads them; evidence
 * queries run as the caller, so a case never holds rows the caller can't read.
 */
@injectable()
export class DetectionCaseBuilder {
  constructor(
    @inject(DetectionAccountService) private readonly account: DetectionAccountService,
    @inject(AccountScope) private readonly accountScope: AccountScope,
    @inject(CoreStartToken('elasticsearch'))
    private readonly elasticsearch: CoreStart['elasticsearch'],
    @inject(PluginSetup<CPSServerSetup>('cps'))
    @optional()
    private readonly cps: CPSServerSetup | undefined,
    @inject(CoreLogger) private readonly logger: Logger
  ) {}

  /**
   * The cases of up to `TRIAGER_BATCH_MAX` detections, oldest signal first. A case whose signal
   * join scoring relates to an earlier signal of the batch is a `join` case: each such signal is
   * a candidate event of one member, ranked and limited by the same join decision the engine uses.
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

    const { planned, unmapped } = await this.asAccount({
      request,
      spaceId,
      fn: (scope) => this.planBatch({ scope, spaceId, detections }),
    });
    if (unmapped.length > 0) {
      this.logger.warn(
        `Detection case batch skipped ${unmapped.length} unmapped detection(s): ${unmapped
          .map(({ detection_id: id, reason }) => `${id} (${reason})`)
          .join(', ')}`
      );
    }
    // One reader for the batch: a join case's E2 is an earlier case's E1, read once, and the
    // query cap covers the whole batch.
    const reader = createEvidenceReader({
      esClient: this.elasticsearch.client.asScoped(request).asCurrentUser,
    });
    const cases = await Promise.all(planned.map((plan) => this.readCase({ reader, ...plan })));
    return unmapped.length > 0 ? { cases, unmapped } : { cases };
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
   * why. Rejects when none maps, with the reason of the first.
   */
  private async mapDetections({
    scope,
    spaceId,
    detections,
  }: {
    scope: AccountScopeContainer;
    spaceId: string;
    detections: CaseDetection[];
  }): Promise<{ mapped: MappedDetection[]; unmapped: UnmappedCase[] }> {
    const knowledge = scope.get(KnowledgeIndicators);
    const sourceIds = [...new Set(detections.map(({ source_id: sourceId }) => sourceId))];
    const [knowledgeIndicators, features] = await Promise.all([
      knowledge.listQueries({ sourceIds }),
      knowledge.listFeatures({ sourceIds, types: ['entity'] }),
    ]);
    const { signals, unmapped } = detectionsToSignals({
      detections,
      knowledgeIndicators,
      features,
      spaceId,
      cpsEnabled: this.cps?.getCpsEnabled() ?? false,
    });
    const skipped = unmapped.map(({ detection_id: detectionId, reason, note }): UnmappedCase => ({
      detection_id: detectionId,
      reason: (note ?? reason ?? 'unmapped').slice(0, UNMAPPED_REASON_MAX_LENGTH),
    }));
    const [firstSkipped] = skipped;
    if (firstSkipped && signals.length === 0) {
      throw new EngineHttpError(
        getDetectionNotMappedMessage({
          detectionId: firstSkipped.detection_id,
          reason: firstSkipped.reason,
        }),
        400
      );
    }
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
   * engine's join scoring ranks them, and its join decision picks the few the judge is shown.
   */
  private async planBatch({
    scope,
    spaceId,
    detections,
  }: {
    scope: AccountScopeContainer;
    spaceId: string;
    detections: CaseDetection[];
  }): Promise<{ planned: PlannedCase[]; unmapped: UnmappedCase[] }> {
    const { mapped, unmapped } = await this.mapDetections({ scope, spaceId, detections });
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

    const planned = await Promise.all(
      ordered.map(async (entry, index): Promise<PlannedCase> => {
        const earlier = ordered.slice(0, index);
        const signal = toJoinSignal(entry.signal, nodes);
        const openEvents = earlier.map((mate) => toStandInEvent(mate, nodes));
        const dependencies = await readJoinDependencies({ map: dependencyMap, signal, openEvents });
        const { candidates } = scoreJoinCandidates({ signal, openEvents, dependencies });
        const decision = decideJoin({ candidates });
        if (decision.decision === 'new') {
          return { ...entry, candidates: [], omittedCandidates: 0 };
        }
        // `decideJoin` joins on its own only when acceptance is on, which the engine decides; this
        // case still needs a judgment, so the accepted candidate is the one it is shown.
        const shown = decision.decision === 'join' ? [decision.candidate] : decision.candidates;
        return {
          ...entry,
          candidates: shown.flatMap((candidate) => toCaseCandidate({ candidate, earlier }) ?? []),
          omittedCandidates: decision.decision === 'ask' ? decision.omitted : 0,
        };
      })
    );
    return { planned, unmapped };
  }

  /** The case of one mapped detection, with the rows of its found evidence. */
  private async readCase({
    reader,
    detection,
    signal,
    candidates,
    omittedCandidates,
  }: PlannedCase & { reader: EvidenceReader }): Promise<DetectionCaseData> {
    const { case: judgeCase } =
      candidates.length > 0
        ? await buildCase({
            kind: 'join',
            signal,
            reader,
            candidates,
            omittedCandidates,
            keepOwnSeries: true,
          })
        : await buildCase({ kind: 'new_event', signal, reader });
    const rows: Record<string, EvidenceRow[]> = {};
    for (const item of judgeCase.evidence) {
      if (item.result !== 'found') continue;
      // The reader keeps every result of the build, so this is not a second query.
      const read = await reader.read(item.query);
      if (read.result === 'found') rows[item.id] = read.rows;
    }

    return {
      source_id: detection.source_id,
      detection_id: detection.detection_id,
      case: judgeCase,
      rows,
    };
  }

  private async asAccount<T>({
    request,
    spaceId,
    fn,
  }: {
    request: KibanaRequest;
    spaceId: string;
    fn: (scope: AccountScopeContainer) => Promise<T>;
  }): Promise<T> {
    if (!(await this.account.canManageNightshift({ request, spaceId }))) {
      throw new EngineHttpError(getDetectionCaseForbiddenMessage(), 403);
    }
    await this.account.assertServiceAccountActsForSpace({ request, spaceId });
    return this.account.asDetectionEngineAccount({
      request,
      spaceId,
      fn: (accountRequest) =>
        this.accountScope.run({ accountRequest, spaceId, runId: uuidv4(), fn }),
    });
  }
}
