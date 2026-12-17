/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable, optional } from 'inversify';
import { v4 as uuidv4 } from 'uuid';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import { PluginSetup } from '@kbn/core-di';
import { CoreStart as CoreStartToken } from '@kbn/core-di-server';
import type { CPSServerSetup } from '@kbn/cps/server';
import type { IDependencyMap } from '../../../common/dependency_map';
import type { CaseDetection } from '../../../common/detection_case';
import { DependencyMap } from '../dependency_map/tokens';
import { memoizeDependencyMap } from '../dependency_map/memoize_dependency_map';
import { AccountScope } from '../engine/account_scope';
import type { AccountScopeContainer } from '../engine/account_scope';
import { KnowledgeIndicators } from '../engine/tokens';
import { EngineHttpError } from '../errors/engine_http_error';
import { getDetectionCaseForbiddenMessage, getDetectionNotMappedMessage } from '../error_messages';
import { DetectionAccountService } from '../service_account/detection_account';
import { detectionsToSignals } from '../triage/detections_to_signals';
import { buildCase } from './build_case';
import { createEvidenceReader } from './evidence_reader';
import type { EvidenceRow } from './evidence_types';
import type { JudgeCase } from './judge_case_types';

/** What the triager's case attachment holds. */
export interface DetectionCaseData {
  /** The Nightshift source the detection came from; `lookup_service_topology` reads its map. */
  source_id: string;
  detection_id: string;
  case: JudgeCase;
  /** The rows of each `found` evidence item, by evidence id: what `detection_read_case_evidence` returns. */
  rows: Record<string, EvidenceRow[]>;
}

type Neighborhood = Awaited<ReturnType<IDependencyMap['neighborhoodOf']>>;

/**
 * Builds the triager's case for one detection and answers its dependency lookups, for a caller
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
    private readonly cps: CPSServerSetup | undefined
  ) {}

  /** The new-event case of the detection, with the rows of its found evidence. */
  public async build({
    request,
    spaceId,
    detection,
  }: {
    request: KibanaRequest;
    spaceId: string;
    detection: CaseDetection;
  }): Promise<DetectionCaseData> {
    const reader = createEvidenceReader({
      esClient: this.elasticsearch.client.asScoped(request).asCurrentUser,
    });
    const {
      signals: [signal],
      unmapped,
    } = await this.asAccount({
      request,
      spaceId,
      fn: async (scope) => {
        const knowledge = scope.get(KnowledgeIndicators);
        const sourceIds = [detection.source_id];
        const [knowledgeIndicators, features] = await Promise.all([
          knowledge.listQueries({ sourceIds }),
          knowledge.listFeatures({ sourceIds, types: ['entity'] }),
        ]);
        return detectionsToSignals({
          detections: [detection],
          knowledgeIndicators,
          features,
          spaceId,
          cpsEnabled: this.cps?.getCpsEnabled() ?? false,
        });
      },
    });
    if (!signal) {
      throw new EngineHttpError(
        getDetectionNotMappedMessage({
          detectionId: detection.detection_id,
          reason: unmapped[0]?.note ?? unmapped[0]?.reason ?? 'unmapped',
        }),
        400
      );
    }

    const { case: judgeCase } = await buildCase({ kind: 'new_event', signal, reader });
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
