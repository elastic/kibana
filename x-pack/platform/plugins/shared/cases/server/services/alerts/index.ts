/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import pMap from 'p-map';
import pRetry from 'p-retry';
import { castArray, isEmpty } from 'lodash';

import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { isNonLocalIndexName } from '@kbn/es-query';
import {
  ALERT_RULE_TYPE_ID,
  ATTACK_DISCOVERY_SCHEDULES_ALERT_TYPE_ID,
  SPACE_IDS,
} from '@kbn/rule-data-utils';
import type { STATUS_VALUES } from '@kbn/rule-registry-plugin/common/technical_rule_data_field_names';
import {
  ALERT_WORKFLOW_REASON,
  ALERT_WORKFLOW_STATUS,
  ALERT_WORKFLOW_STATUS_UPDATED_AT,
} from '@kbn/rule-registry-plugin/common/technical_rule_data_field_names';
import type { MgetResponse } from '@elastic/elasticsearch/lib/api/types';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server';
import type { PublicMethodsOf } from '@kbn/utility-types';
import {
  ATTACK_DISCOVERY_AD_HOC_RULE_TYPE_ID,
  ATTACK_DISCOVERY_DATA_GENERATOR_RULE_TYPE_ID,
  isAttackDiscoveryIndex,
  toReadableAttackIndexPattern,
} from '@kbn/elastic-assistant-common';
import { CaseStatuses } from '../../../common/types/domain';
import { MAX_ALERTS_PER_CASE, MAX_CONCURRENT_SEARCHES } from '../../../common/constants';
import { createCaseError } from '../../common/error';
import type { AlertIndexClaim, AlertInfo } from '../../common/types';
import type {
  RemoveCaseIdFromAlertsRequest,
  UpdateAlertCasesRequest,
  UpdateAlertStatusRequest,
} from '../../client/alerts/types';
import type { AggregationBuilder, AggregationResponse } from '../../client/metrics/types';
import type { CasesEventBus } from '../../events/event_bus';

export class AlertService {
  constructor(
    private readonly scopedClusterClient: ElasticsearchClient,
    private readonly internalClusterClient: ElasticsearchClient,
    private readonly logger: Logger,
    private readonly alertsClient: PublicMethodsOf<AlertsClient>,
    private readonly casesEventBus?: CasesEventBus,
    private readonly request?: KibanaRequest
  ) {}

  public async executeAggregations({
    aggregationBuilders,
    alerts,
  }: {
    aggregationBuilders: Array<AggregationBuilder<unknown>>;
    alerts: AlertIdIndex[];
  }): Promise<AggregationResponse> {
    try {
      const { ids, indices } = AlertService.getUniqueIdsIndices(alerts);

      const builtAggs = aggregationBuilders.reduce((acc, agg) => {
        return Object.assign(acc, agg.build());
      }, {});

      const res = await this.scopedClusterClient.search({
        index: indices,
        ignore_unavailable: true,
        query: { ids: { values: ids } },
        size: 0,
        aggregations: builtAggs,
      });

      return res.aggregations;
    } catch (error) {
      const aggregationNames = aggregationBuilders.map((agg) => agg.getName());

      throw createCaseError({
        message: `Failed to execute aggregations [${aggregationNames.join(',')}]: ${error}`,
        error,
        logger: this.logger,
      });
    }
  }

  private static getUniqueIdsIndices(alerts: AlertIdIndex[]): { ids: string[]; indices: string[] } {
    const { ids, indices } = alerts.reduce(
      (acc, alert) => {
        acc.ids.add(alert.id);
        acc.indices.add(alert.index);
        return acc;
      },
      { ids: new Set<string>(), indices: new Set<string>() }
    );

    return {
      ids: Array.from(ids),
      indices: Array.from(indices),
    };
  }

  public async updateAlertsStatus(alerts: UpdateAlertStatusRequest[]): Promise<number> {
    try {
      const bucketedAlerts = this.bucketAlerts(alerts);
      const indexBuckets = Array.from(bucketedAlerts.entries());

      let prefetchResult:
        | { previousStatusMap: Map<string, STATUS_VALUES>; changeableKeys: Set<string> }
        | undefined;
      if (this.casesEventBus?.hasAlertStatusChangedListeners() && this.request) {
        try {
          prefetchResult = await pRetry(() => this.prefetchPreviousStatuses(alerts), {
            retries: 3,
          });
        } catch (err) {
          this.logger.warn(
            `Failed to prefetch previous alert statuses for Cases event bus: ${err}`
          );
        }
      }

      const updateResults = await pMap(
        indexBuckets,
        async (indexBucket: [string, StatusAndReasonBuckets]) => this.updateByQuery(indexBucket),
        { concurrency: MAX_CONCURRENT_SEARCHES }
      );

      if (this.casesEventBus && this.request && prefetchResult !== undefined) {
        // Isolate event dispatch: a listener exception must not change the mutation result.
        try {
          this.emitStatusChangedEvents(
            alerts,
            prefetchResult.previousStatusMap,
            prefetchResult.changeableKeys,
            this.casesEventBus,
            this.request
          );
        } catch (err) {
          this.logger.error(`Failed to emit alertStatusChanged events: ${err}`);
        }
      }

      return updateResults.reduce((acc, updatedCount) => acc + updatedCount, 0);
    } catch (error) {
      throw createCaseError({
        message: `Failed to update alert status ids: ${JSON.stringify(alerts)}: ${error}`,
        error,
        logger: this.logger,
      });
    }
  }

  /**
   * True when the document has a non-null workflow status field. `getUpdateAlertsStatusScript`
   * sets `ctx.op = 'noop'` when both `kibana.alert.workflow_status` and `signal.status` are
   * null or missing, so such documents never transition and must not emit status events.
   */
  private static hasWorkflowStatusField(source: unknown): boolean {
    if (typeof source !== 'object' || source === null) return false;
    const s = source as Record<string, unknown>;
    if (s[ALERT_WORKFLOW_STATUS] != null) return true;
    const signal = s.signal;
    return (
      typeof signal === 'object' &&
      signal !== null &&
      (signal as Record<string, unknown>).status != null
    );
  }

  private static parseWorkflowStatus(source: unknown): STATUS_VALUES | undefined {
    if (typeof source !== 'object' || source === null) return undefined;
    const s = source as Record<string, unknown>;
    const modern = s[ALERT_WORKFLOW_STATUS];
    if (modern != null) {
      // A non-null modern field is authoritative; do not fall back to signal.status.
      if (
        modern === 'open' ||
        modern === 'acknowledged' ||
        modern === 'in-progress' ||
        modern === 'closed'
      ) {
        return modern;
      }
      return undefined;
    }
    // Legacy .siem-signals documents only have signal.status; use it as a fallback.
    const signal = s.signal;
    if (typeof signal === 'object' && signal !== null) {
      const legacy = (signal as Record<string, unknown>).status;
      if (
        legacy === 'open' ||
        legacy === 'acknowledged' ||
        legacy === 'in-progress' ||
        legacy === 'closed'
      ) {
        return legacy as STATUS_VALUES;
      }
    }
    return undefined;
  }

  private async prefetchPreviousStatuses(alerts: UpdateAlertStatusRequest[]): Promise<{
    previousStatusMap: Map<string, STATUS_VALUES>;
    // Keys of documents the update script can actually mutate, i.e. found AND carrying a
    // non-null status field. Narrower than "found" on purpose: a status-less attachment is
    // a guaranteed Elasticsearch no-op and must not start a workflow.
    changeableKeys: Set<string>;
  }> {
    const docs = alerts.reduce<Array<{ _id: string; _index: string }>>((acc, a) => {
      if (!AlertService.isEmptyAlert(a)) {
        acc.push({ _id: a.id, _index: a.index });
      }
      return acc;
    }, []);
    if (docs.length === 0) return { previousStatusMap: new Map(), changeableKeys: new Set() };
    const response = await this.scopedClusterClient.mget({
      docs,
      _source_includes: [ALERT_WORKFLOW_STATUS, 'signal.status'],
    });
    const previousStatusMap = new Map<string, STATUS_VALUES>();
    const changeableKeys = new Set<string>();
    for (const doc of response.docs) {
      if ('found' in doc && doc.found && doc._id != null && doc._index != null) {
        const key = `${doc._index}:${doc._id}`;
        // Track status-field presence separately from parseWorkflowStatus, which returns
        // undefined both for an invalid non-null status (a real, repairable transition)
        // and for a document with no status field at all (an Elasticsearch no-op).
        if (AlertService.hasWorkflowStatusField(doc._source)) {
          changeableKeys.add(key);
        }
        const previousStatus = AlertService.parseWorkflowStatus(doc._source);
        if (previousStatus !== undefined) {
          previousStatusMap.set(key, previousStatus);
        }
      }
    }
    return { previousStatusMap, changeableKeys };
  }

  private emitStatusChangedEvents(
    alerts: UpdateAlertStatusRequest[],
    previousStatusMap: Map<string, STATUS_VALUES>,
    changeableKeys: Set<string>,
    casesEventBus: CasesEventBus,
    request: KibanaRequest
  ) {
    const idToIndex = new Map<string, string>();
    const byStatus = new Map<STATUS_VALUES, string[]>();
    for (const alert of alerts) {
      if (!AlertService.isEmptyAlert(alert)) {
        const translatedStatus = this.translateStatus(alert);
        const key = `${alert.index}:${alert.id}`;
        const previousStatus = previousStatusMap.get(key);
        // Emit only for alerts the update script can mutate (found, with a non-null status
        // field) whose status is actually changing. Alerts with an unrecognized stored
        // status (previousStatus === undefined) are included — the mutation still succeeds
        // and the event schema does not require a previousStatuses row for every emitted ID.
        const isActualChange = changeableKeys.has(key) && previousStatus !== translatedStatus;
        if (isActualChange) {
          idToIndex.set(alert.id, alert.index);
          const bucket = byStatus.get(translatedStatus);
          if (bucket !== undefined) {
            bucket.push(alert.id);
          } else {
            byStatus.set(translatedStatus, [alert.id]);
          }
        }
      }
    }
    for (const [status, alertIds] of byStatus) {
      const indicesSet = new Set<string>();
      for (const id of alertIds) {
        const index = idToIndex.get(id);
        if (index !== undefined) {
          indicesSet.add(index);
        }
      }
      casesEventBus.emitAlertStatusChanged(request, {
        alertIds,
        status,
        previousStatuses: alertIds.flatMap((id) => {
          const index = idToIndex.get(id);
          const previousStatus =
            index !== undefined ? previousStatusMap.get(`${index}:${id}`) : undefined;
          return previousStatus !== undefined ? [{ id, previousStatus }] : [];
        }),
        alertIdToIndex: Object.fromEntries(idToIndex),
        indices: Array.from(indicesSet),
      });
    }
  }

  private bucketAlerts(alerts: UpdateAlertStatusRequest[]): Map<string, StatusAndReasonBuckets> {
    return alerts.reduce<Map<string, StatusAndReasonBuckets>>((acc, alert) => {
      if (AlertService.isEmptyAlert(alert)) {
        return acc;
      }

      const translatedAlert = { ...alert, status: this.translateStatus(alert) };
      const statusAndReasonBuckets = acc.get(translatedAlert.index);

      if (!statusAndReasonBuckets) {
        acc.set(translatedAlert.index, createStatusAndReasonBuckets(translatedAlert));
      } else {
        updateIndexEntryWithStatusAndReason(statusAndReasonBuckets, translatedAlert);
      }

      return acc;
    }, new Map());
  }

  private static isEmptyAlert(alert: AlertInfo): boolean {
    return isEmpty(alert.id) || isEmpty(alert.index);
  }

  private translateStatus(alert: UpdateAlertStatusRequest): STATUS_VALUES {
    const translatedStatuses: Record<string, STATUS_VALUES> = {
      [CaseStatuses.open]: 'open',
      [CaseStatuses['in-progress']]: 'acknowledged',
      [CaseStatuses.closed]: 'closed',
    };

    const translatedStatus = translatedStatuses[alert.status];
    if (!translatedStatus) {
      this.logger.error(
        `Unable to translate case status ${alert.status} during alert update: ${JSON.stringify(
          alert
        )}`
      );
    }
    return translatedStatus ?? 'open';
  }

  private async updateByQuery([index, statusAndReasonBuckets]: [
    string,
    StatusAndReasonBuckets,
  ]): Promise<number> {
    const statusBuckets = Array.from(statusAndReasonBuckets.entries());
    const updateRequests = statusBuckets.flatMap(([status, reasonToAlerts]) =>
      Array.from(reasonToAlerts.entries()).map(async ([reason, alerts]) => {
        const updateResponse = await this.scopedClusterClient.updateByQuery({
          index,
          conflicts: 'abort',
          script: getUpdateAlertsStatusScript(status, reason),
          // the query here will contain all the ids that have the same status (and reason for closed)
          query: { ids: { values: alerts.map(({ id }) => id) } },
          ignore_unavailable: true,
        });

        return updateResponse?.updated ?? 0;
      })
    );

    const updatesForIndex = await Promise.all(updateRequests);
    return updatesForIndex.reduce((acc, updatedCount) => acc + updatedCount, 0);
  }

  private getNonEmptyAlerts(alerts: AlertInfo[]): AlertInfo[] {
    return alerts.filter((alert) => !AlertService.isEmptyAlert(alert));
  }

  public async getAlerts(alertsInfo: AlertInfo[]): Promise<MgetResponse<Alert> | undefined> {
    try {
      const docs = alertsInfo
        .filter((alert) => !AlertService.isEmptyAlert(alert))
        .slice(0, MAX_ALERTS_PER_CASE)
        .map((alert) => ({ _id: alert.id, _index: alert.index }));

      if (docs.length <= 0) {
        return;
      }

      const results = await this.scopedClusterClient.mget<Alert>({ docs });

      return results;
    } catch (error) {
      throw createCaseError({
        message: `Failed to retrieve alerts ids: ${JSON.stringify(alertsInfo)}: ${error}`,
        error,
        logger: this.logger,
      });
    }
  }

  public async bulkUpdateCases({ alerts, caseIds }: UpdateAlertCasesRequest): Promise<void> {
    try {
      const nonEmptyAlerts = this.getNonEmptyAlerts(alerts);

      if (nonEmptyAlerts.length <= 0) {
        return;
      }

      await this.alertsClient.bulkUpdateCases({
        alerts: nonEmptyAlerts,
        caseIds,
      });
    } catch (error) {
      throw createCaseError({
        message: `Failed to add case info to alerts for caseIds ${caseIds}: ${error}`,
        error,
        logger: this.logger,
      });
    }
  }

  public async removeCaseIdFromAlerts({
    alerts,
    caseId,
  }: RemoveCaseIdFromAlertsRequest): Promise<void> {
    try {
      const nonEmptyAlerts = this.getNonEmptyAlerts(alerts);

      if (nonEmptyAlerts.length <= 0) {
        return;
      }

      await this.alertsClient.removeCaseIdFromAlerts({
        alerts: nonEmptyAlerts,
        caseId,
      });
    } catch (error) {
      /**
       * We intentionally do not throw an error.
       * Users should be able to remove alerts from a case even
       * in the event of an error produced by the alerts client
       */
      this.logger.error(`Failed removing case ${caseId} from alerts: ${error}`);
    }
  }

  public async removeCaseIdsFromAllAlerts({ caseIds }: { caseIds: string[] }): Promise<void> {
    try {
      if (caseIds.length <= 0) {
        return;
      }

      await this.alertsClient.removeCaseIdsFromAllAlerts({
        caseIds,
      });
    } catch (error) {
      /**
       * We intentionally do not throw an error.
       * Users should be able to remove alerts from cases even
       * in the event of an error produced by the alerts client
       */
      this.logger.error(`Failed removing cases ${caseIds} for all alerts: ${error}`);
    }
  }

  /**
   * Authorizes alert attachments through alerting RBAC and rejects alerts whose space ids exclude
   * the case's space, which the case's alerts table would never show even though they count
   * towards its total.
   */
  public async ensureAlertsAuthorized({
    alerts,
    spaceId,
  }: {
    alerts: AlertInfo[];
    spaceId: string;
  }): Promise<void> {
    try {
      const nonEmptyAlerts = this.getNonEmptyAlerts(alerts);

      if (nonEmptyAlerts.length <= 0) {
        return;
      }

      this.rejectNonLocalIndices(nonEmptyAlerts, 'an alert');
      AlertService.rejectIndexPatterns(nonEmptyAlerts);

      await this.alertsClient.ensureAllAlertsAuthorizedRead({
        alerts: nonEmptyAlerts,
      });

      await this.rejectAlertsOutsideSpace(nonEmptyAlerts, spaceId);
    } catch (error) {
      throw createCaseError({
        message: `Failed to authorize alerts: ${error}`,
        error,
        logger: this.logger,
      });
    }
  }

  /**
   * Rejects alerts whose `kibana.space_ids` lists neither the case's space nor `*` (all spaces).
   *
   * Reads, with the internal client and a realtime `mget`, the exact pairs rule_registry's
   * authorization check just read, so callers without index privileges cannot skip the check and
   * unrefreshed alerts are still seen.
   *
   * References `mget` cannot resolve (e.g. an alias spanning several indices) fall back to an
   * internal `search` of `kibana.space_ids`. rule_registry skips those, so every hit is authorized
   * on its concrete `_index` before its space is used; otherwise the response would reveal the space
   * of an alert the caller cannot read. That search is not realtime, which only affects these
   * references. Missing alerts and alerts without space ids are left alone, as in rule_registry.
   */
  private async rejectAlertsOutsideSpace(alerts: AlertInfo[], spaceId: string): Promise<void> {
    const pairs = new Map<string, AlertInfo>();

    for (const { id, index } of alerts) {
      pairs.set(JSON.stringify([index, id]), { id, index });
    }

    const requested = Array.from(pairs.values());
    const { docs } = await this.internalClusterClient.mget<AlertSpaceFields>({
      docs: requested.map(({ id, index }) => ({ _id: id, _index: index })),
      _source: [SPACE_IDS],
    });

    const outsideSpaceIds = new Set<string>();
    const unresolvedIdsByIndex = new Map<string, Set<string>>();

    docs.forEach((doc, position) => {
      if ('error' in doc) {
        // The response does not always echo the requested index (e.g. an alias), so use the request.
        const { id, index } = requested[position];
        const ids = unresolvedIdsByIndex.get(index) ?? new Set<string>();
        ids.add(id);
        unresolvedIdsByIndex.set(index, ids);
        return;
      }

      if (doc.found && AlertService.isOutsideSpace(doc._source, spaceId)) {
        outsideSpaceIds.add(doc._id);
      }
    });

    const hitsByIndex = await pMap(
      Array.from(unresolvedIdsByIndex.entries()),
      async ([index, idSet]): Promise<FallbackHit[]> => {
        const ids = Array.from(idSet);

        try {
          const { hits, _shards: shards } =
            await this.internalClusterClient.search<AlertSpaceFields>({
              index,
              // Not `ids.length`: a document id can exist in several backing indices, and every copy
              // must come back. 10000 is the default `max_result_window`; ids per case are capped far below.
              size: 10000,
              query: { bool: { filter: [{ ids: { values: ids } }] } },
              _source: [SPACE_IDS],
              track_total_hits: false,
              ignore_unavailable: true,
              allow_no_indices: true,
            });

          // A failed shard may hold one of the alerts; skipping it would skip the check.
          if ((shards?.failed ?? 0) > 0) {
            throw new Error(
              `The space check search failed on ${shards.failed} shard(s) of ${index}`
            );
          }

          return hits.hits.flatMap(({ _id: id, _index: concreteIndex, _source: source }) =>
            id != null ? [{ id, index: concreteIndex, source }] : []
          );
        } catch (error) {
          if (!AlertService.isRejectedIndexName(error)) {
            throw error;
          }

          this.logger.debug(
            `Skipping the space check of the alerts referenced through ${index}: ${ids.join(', ')}`
          );

          return [];
        }
      },
      { concurrency: MAX_CONCURRENT_SEARCHES }
    );

    const fallbackHits = new Map<string, FallbackHit>();

    for (const hit of hitsByIndex.flat()) {
      fallbackHits.set(JSON.stringify([hit.index, hit.id]), hit);
    }

    if (fallbackHits.size > 0) {
      await this.alertsClient.ensureAllAlertsAuthorizedRead({
        alerts: Array.from(fallbackHits.values()).map(({ id, index }) => ({ id, index })),
      });

      fallbackHits.forEach(({ id, source }) => {
        if (AlertService.isOutsideSpace(source, spaceId)) {
          outsideSpaceIds.add(id);
        }
      });
    }

    if (outsideSpaceIds.size > 0) {
      throw Boom.badRequest(
        `Referenced alert(s) do not belong to space ${spaceId}: ${Array.from(outsideSpaceIds).join(
          ', '
        )}`
      );
    }
  }

  /** Alerts without space ids pass: the document does not decide their visibility. */
  private static isOutsideSpace(source: AlertSpaceFields | undefined, spaceId: string): boolean {
    const spaceIds = castArray(source?.[SPACE_IDS] ?? []);

    return spaceIds.length > 0 && !spaceIds.includes(spaceId) && !spaceIds.includes('*');
  }

  /**
   * Rejects wildcard, comma-separated and `_all` index references: the space check falls back to an
   * internal search of the referenced index, which must not reach indices the reference only
   * matches by pattern.
   */
  private static rejectIndexPatterns(alerts: AlertInfo[]): void {
    const patternAlert = alerts.find(
      ({ index }) => index.includes('*') || index.includes(',') || index === '_all'
    );

    if (patternAlert != null) {
      throw Boom.badRequest(
        `Cannot attach an alert through an index pattern: ${patternAlert.index}`
      );
    }
  }

  /**
   * Rejects CPS/CCS index references before any `mget` — rule_registry's own authorization check
   * silently skips (doesn't throw) a hit missing `_source`, which is what a cross-project `mget` returns.
   */
  private rejectNonLocalIndices(alerts: AlertInfo[], label: string): void {
    const nonLocalAlert = alerts.find((alert) => isNonLocalIndexName(alert.index));

    if (nonLocalAlert != null) {
      throw Boom.badRequest(
        `Cannot attach ${label} from a linked project or remote cluster index: ${nonLocalAlert.index}`
      );
    }
  }

  /**
   * Rejects indices outside the two attack discovery families, so a document elsewhere that merely
   * carries an attack discovery rule type and space id cannot pass the checks that follow.
   */
  private rejectNonAttackIndices(attacks: AlertInfo[]): void {
    const foreignAttack = attacks.find((attack) => !isAttackDiscoveryIndex(attack.index));

    if (foreignAttack != null) {
      throw Boom.badRequest(
        `Cannot attach an attack from an index that is not an attack discovery index: ${foreignAttack.index}`
      );
    }
  }

  /**
   * Authorizes attack attachments, rejecting references that are missing, not attack discoveries,
   * or in another space. Unlike `ensureAlertsAuthorized`, a missing reference is an error.
   */
  public async ensureAttacksAuthorized({
    attacks,
    spaceId,
  }: {
    attacks: AlertInfo[];
    spaceId: string;
  }): Promise<void> {
    try {
      const nonEmptyAttacks = this.getNonEmptyAlerts(attacks);

      if (nonEmptyAttacks.length <= 0) {
        return;
      }

      this.rejectNonLocalIndices(nonEmptyAttacks, 'an attack');
      this.rejectNonAttackIndices(nonEmptyAttacks);

      const sourcesById = await this.fetchAttackAuthorizationSources(nonEmptyAttacks);

      const missingIds = nonEmptyAttacks
        .filter((attack) => !sourcesById.has(attack.id))
        .map((attack) => attack.id);

      if (missingIds.length > 0) {
        throw Boom.badRequest(`Referenced attack(s) not found: ${missingIds.join(', ')}`);
      }

      const invalidIds = nonEmptyAttacks
        .filter(
          (attack) => !AlertService.isAttackInSpace(sourcesById.get(attack.id)?.fields, spaceId)
        )
        .map((attack) => attack.id);

      if (invalidIds.length > 0) {
        throw Boom.badRequest(
          `Referenced document(s) are not attack discoveries in space ${spaceId}: ${invalidIds.join(
            ', '
          )}`
        );
      }

      await this.ensureScheduledAttacksAuthorized(nonEmptyAttacks, sourcesById);
    } catch (error) {
      throw createCaseError({
        message: `Failed to authorize attacks: ${error}`,
        error,
        logger: this.logger,
      });
    }
  }

  /**
   * Whether Elasticsearch refused a read because the caller holds no privilege on what it searched.
   *
   * A caller with read somewhere else gets an empty result for an index or pattern it cannot see,
   * because it resolves to no authorized index. A caller with no index privileges at all is
   * refused the search action outright, before resolution, so the same absence arrives as an
   * error instead. Both mean the document is not readable, so they must be treated alike.
   */
  private static isUnauthorizedRead(error: unknown): boolean {
    const candidate = error as {
      statusCode?: number;
      body?: { error?: { type?: string } };
    };

    return candidate?.statusCode === 403 || candidate?.body?.error?.type === 'security_exception';
  }

  /**
   * Whether Elasticsearch rejected a searched index, or an `_index` value filtered on, as invalid
   * or missing.
   *
   * Attachment and selection indices are free text, so such a rejection means the referenced
   * documents cannot be found there, not that the search itself failed. Shard-level rejections,
   * such as an invalid `_index` filter value, arrive as root causes of a search phase failure.
   */
  private static isRejectedIndexName(error: unknown): boolean {
    const candidate = error as {
      body?: { error?: { type?: string; root_cause?: Array<{ type?: string }> } };
    };
    const { type, root_cause: rootCauses = [] } = candidate?.body?.error ?? {};

    return [type, ...rootCauses.map((rootCause) => rootCause.type)].some(
      (errorType) =>
        errorType === 'invalid_index_name_exception' || errorType === 'index_not_found_exception'
    );
  }

  /**
   * Reads each referenced attack's authorization fields as the caller, keyed by `_id`.
   *
   * Searches an index pattern rather than `mget`-ing the attachment's index: privileges are granted
   * on the alias family, not the concrete backing index `metadata.index` holds, and single-document
   * operations against the alias fail once it spans more than one index, i.e. after the first
   * rollover. Callers must call `rejectNonAttackIndices` first.
   */
  private async fetchAttackAuthorizationSources(
    attacks: AlertInfo[]
  ): Promise<Map<string, AttackAuthorizationSource>> {
    const idsByPattern = new Map<string, string[]>();

    for (const attack of attacks) {
      const pattern = toReadableAttackIndexPattern(attack.index);
      const ids = idsByPattern.get(pattern);
      if (ids) {
        ids.push(attack.id);
      } else {
        idsByPattern.set(pattern, [attack.id]);
      }
    }

    const sourcesById = new Map<string, AttackAuthorizationSource>();

    await pMap(
      Array.from(idsByPattern.entries()),
      async ([index, ids]) => {
        let hits;

        try {
          ({ hits } = await this.scopedClusterClient.search<AttackAuthorizationFields>({
            index,
            size: ids.length,
            query: { ids: { values: ids } },
            _source: [ALERT_RULE_TYPE_ID, SPACE_IDS],
            // A pattern that currently resolves to nothing is a missing attack, not a failure.
            ignore_unavailable: true,
            allow_no_indices: true,
          }));
        } catch (error) {
          if (!AlertService.isUnauthorizedRead(error)) {
            throw error;
          }

          // Leaving the ids unresolved reports them as not found, the same as an empty result.
          this.logger.debug(
            `Caller cannot read ${index}, treating its referenced attacks as not found: ${ids.join(
              ', '
            )}`
          );

          return;
        }

        for (const hit of hits.hits) {
          if (hit._id != null) {
            sourcesById.set(hit._id, { index: hit._index, fields: hit._source });
          }
        }
      },
      { concurrency: MAX_CONCURRENT_SEARCHES }
    );

    return sourcesById;
  }

  /**
   * Returns the claims whose alert lives in the claimed index and is reachable through the index
   * its attachment stores, searching that stored index as the caller.
   *
   * Some attach paths store the alerts alias rather than the backing index, and single-document
   * operations against an alias fail once it spans more than one index. Each claimed pair is
   * checked exactly, because ids are unique only within an index, so an alias can expose the same
   * id in several backing indices. Claims the caller cannot read, whose alert no longer exists, or
   * whose stored index is remote or rejected by Elasticsearch are left out of the result.
   */
  public async confirmAlertIndices({
    claims,
  }: {
    claims: AlertIndexClaim[];
  }): Promise<AlertIndexClaim[]> {
    try {
      const idsByIndexByAttachedIndex = new Map<string, Map<string, Set<string>>>();

      for (const { id, index, attachedIndex } of claims) {
        // Hits report local concrete indices, whose names never contain ':', so such a claim can
        // never be confirmed, and a value like ':' would fail the `_index` filter outright.
        const isConfirmable =
          !isEmpty(id) &&
          !isEmpty(index) &&
          !index.includes(':') &&
          !isEmpty(attachedIndex) &&
          !isNonLocalIndexName(attachedIndex);

        if (isConfirmable) {
          const idsByIndex =
            idsByIndexByAttachedIndex.get(attachedIndex) ?? new Map<string, Set<string>>();
          const ids = idsByIndex.get(index) ?? new Set<string>();
          ids.add(id);
          idsByIndex.set(index, ids);
          idsByIndexByAttachedIndex.set(attachedIndex, idsByIndex);
        }
      }

      const confirmed = await pMap(
        Array.from(idsByIndexByAttachedIndex.entries()),
        async ([attachedIndex, idsByIndex]): Promise<AlertIndexClaim[]> => {
          const claimedPairs = Array.from(idsByIndex.entries(), ([index, ids]) => ({
            index,
            ids: Array.from(ids),
          }));
          let hits;

          try {
            ({ hits } = await this.scopedClusterClient.search({
              index: attachedIndex,
              // A concrete index holds one document per id at most, so each claimed pair is one hit
              // at most. A claim naming an alias or pattern can match more, but is never confirmed.
              size: claimedPairs.reduce((count, { ids }) => count + ids.length, 0),
              query: {
                bool: {
                  should: claimedPairs.map(({ index, ids }) => ({
                    bool: { filter: [{ term: { _index: index } }, { ids: { values: ids } }] },
                  })),
                  minimum_should_match: 1,
                },
              },
              _source: false,
              track_total_hits: false,
              // A stored index that no longer resolves to anything holds no alerts.
              ignore_unavailable: true,
              allow_no_indices: true,
            }));
          } catch (error) {
            const isUnauthorized = AlertService.isUnauthorizedRead(error);
            if (!isUnauthorized && !AlertService.isRejectedIndexName(error)) {
              throw error;
            }

            const reason = isUnauthorized
              ? 'the caller cannot read it'
              : 'Elasticsearch rejected an index name';
            const claimed = claimedPairs.flatMap(({ index, ids }) =>
              ids.map((id) => `${id} in ${index}`)
            );
            this.logger.debug(
              `Leaving the alerts claimed through ${attachedIndex} unconfirmed because ${reason}: ${claimed.join(
                ', '
              )}`
            );

            return [];
          }

          // An `_index` filter also matches aliases and patterns, so only exact pairs are confirmed.
          return hits.hits.flatMap(({ _id: id, _index: index }) =>
            id != null && idsByIndex.get(index)?.has(id) ? [{ id, index, attachedIndex }] : []
          );
        },
        { concurrency: MAX_CONCURRENT_SEARCHES }
      );

      return confirmed.flat();
    } catch (error) {
      throw createCaseError({
        message: `Failed to confirm alert indices: ${error}`,
        error,
        logger: this.logger,
      });
    }
  }

  /**
   * Runs alerting RBAC over the scheduled attacks of an already space-checked batch.
   *
   * Ad-hoc attacks are skipped because their rule type is never registered, so RBAC would reject
   * them for every non-superuser; the caller-scoped search is their authorization instead.
   * Attacks are paired with their sources by `_id`, and RBAC is given the resolved `_index`, never
   * the caller-supplied one, so it checks the same document whose rule type was read.
   */
  private async ensureScheduledAttacksAuthorized(
    attacks: AlertInfo[],
    sourcesById: Map<string, AttackAuthorizationSource>
  ): Promise<void> {
    const scheduledAttacks = attacks.flatMap((attack) => {
      const source = sourcesById.get(attack.id);

      return AlertService.isScheduledAttack(source?.fields)
        ? [{ ...attack, index: source?.index ?? attack.index }]
        : [];
    });

    if (scheduledAttacks.length <= 0) {
      return;
    }

    await this.alertsClient.ensureAllAlertsAuthorizedRead({ alerts: scheduledAttacks });
  }

  /**
   * The rule types that write attack discovery alerts. The data generator is only registered in
   * dev mode or on Elastic-staff cloud deployments, so accepting it does not widen production.
   */
  private static isAttackDiscoveryRuleType(ruleTypeId: string | undefined): boolean {
    return (
      ruleTypeId === ATTACK_DISCOVERY_SCHEDULES_ALERT_TYPE_ID ||
      ruleTypeId === ATTACK_DISCOVERY_AD_HOC_RULE_TYPE_ID ||
      ruleTypeId === ATTACK_DISCOVERY_DATA_GENERATOR_RULE_TYPE_ID
    );
  }

  private static isAttackInSpace(
    source: AttackAuthorizationFields | undefined,
    spaceId: string
  ): boolean {
    if (source == null) {
      return false;
    }

    const spaceIds = source[SPACE_IDS];

    return (
      AlertService.isAttackDiscoveryRuleType(source[ALERT_RULE_TYPE_ID]) &&
      Array.isArray(spaceIds) &&
      spaceIds.includes(spaceId)
    );
  }

  private static isScheduledAttack(source: AttackAuthorizationFields | undefined): boolean {
    return source?.[ALERT_RULE_TYPE_ID] === ATTACK_DISCOVERY_SCHEDULES_ALERT_TYPE_ID;
  }

  /**
   * Existence check for non-alert indexed attachments (events) — no alerting RBAC, and CPS/CCS
   * refs are rejected before `mget`.
   */
  public async ensureDocumentsExist({ alerts }: { alerts: AlertInfo[] }): Promise<void> {
    try {
      const nonEmptyAlerts = this.getNonEmptyAlerts(alerts);

      if (nonEmptyAlerts.length <= 0) {
        return;
      }

      this.rejectNonLocalIndices(nonEmptyAlerts, 'an event');

      const results = await this.getAlerts(nonEmptyAlerts);
      const missingEventIds = (results?.docs ?? [])
        .filter((doc) => !('found' in doc && doc.found))
        .map((doc) => doc._id);

      if (missingEventIds.length > 0) {
        throw Boom.badRequest(`Referenced event(s) not found: ${missingEventIds.join(', ')}`);
      }
    } catch (error) {
      throw createCaseError({
        message: `Failed to verify referenced events exist: ${error}`,
        error,
        logger: this.logger,
      });
    }
  }
}

interface TranslatedUpdateAlertRequest {
  id: string;
  index: string;
  status: STATUS_VALUES;
  closingReason?: string;
}
/**
 * Buckets translated alerts by status, and then by close reason.
 * Non-closed statuses use the `undefined` reason bucket.
 */
type StatusAndReasonBuckets = Map<
  STATUS_VALUES,
  Map<string | undefined, TranslatedUpdateAlertRequest[]>
>;

const getUpdateAlertsStatusScript = (status: STATUS_VALUES, reason?: string) => ({
  source: `
    boolean statusChanged = false;
    boolean signalStatusChanged = false;
    if (ctx._source['${ALERT_WORKFLOW_STATUS}'] != null && ctx._source['${ALERT_WORKFLOW_STATUS}'] != params.status) {
      statusChanged = true;
      ctx._source['${ALERT_WORKFLOW_STATUS}'] = params.status;
      ctx._source['${ALERT_WORKFLOW_STATUS_UPDATED_AT}'] = params.updatedAt;
      if (params.reason != null) {
          ctx._source['${ALERT_WORKFLOW_REASON}'] = params.reason;
      }
      if (params.shouldRemoveWorkflowReason) {
        ctx._source.remove('${ALERT_WORKFLOW_REASON}');
      }
    }
    if (
      ctx._source.signal != null &&
      ctx._source.signal.status != null &&
      ctx._source.signal.status != params.status
    ) {
      signalStatusChanged = true;
      ctx._source.signal.status = params.status;
    }

    if (!statusChanged && !signalStatusChanged) {
      ctx.op = 'noop';
    }
  `,
  lang: 'painless',
  params: {
    status,
    updatedAt: new Date().toISOString(),
    shouldRemoveWorkflowReason: status !== 'closed',
    reason: reason ?? null,
  },
});

const getReasonBucketKey = (alert: TranslatedUpdateAlertRequest): string | undefined => {
  return alert.status === 'closed' ? alert.closingReason : undefined;
};

const createStatusAndReasonBuckets = (
  alert: TranslatedUpdateAlertRequest
): StatusAndReasonBuckets => {
  return new Map<STATUS_VALUES, Map<string | undefined, TranslatedUpdateAlertRequest[]>>([
    [alert.status, new Map([[getReasonBucketKey(alert), [alert]]])],
  ]);
};

const updateIndexEntryWithStatusAndReason = (
  statusAndReasonBuckets: StatusAndReasonBuckets,
  alert: TranslatedUpdateAlertRequest
) => {
  const reasonBucketKey = getReasonBucketKey(alert);
  const reasonToAlerts = statusAndReasonBuckets.get(alert.status);

  if (!reasonToAlerts) {
    statusAndReasonBuckets.set(alert.status, new Map([[reasonBucketKey, [alert]]]));
    return;
  }

  const alerts = reasonToAlerts.get(reasonBucketKey);
  if (!alerts) {
    reasonToAlerts.set(reasonBucketKey, [alert]);
    return;
  }

  alerts.push(alert);
};

export interface Alert {
  _id: string;
  _index: string;
  _source: Record<string, unknown>;
}

/** The only `_source` field `ensureAlertsAuthorized` reads back from the referenced alert. */
interface AlertSpaceFields {
  [SPACE_IDS]?: string | string[];
}

/** A document the fallback search returned, keyed by its concrete backing index. */
interface FallbackHit extends AlertInfo {
  source: AlertSpaceFields | undefined;
}

/** The only `_source` fields `ensureAttacksAuthorized` reads back from the referenced document. */
interface AttackAuthorizationFields {
  [ALERT_RULE_TYPE_ID]?: string;
  [SPACE_IDS]?: string[];
}

/** A referenced attack as resolved; `index` is the hit's `_index`, not the attachment's. */
interface AttackAuthorizationSource {
  index: string;
  fields: AttackAuthorizationFields | undefined;
}

interface AlertIdIndex {
  id: string;
  index: string;
}
