/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ElasticsearchClient,
  ISavedObjectsRepository,
  KibanaRequest,
  Logger,
} from '@kbn/core/server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { AlertingServerStart as AlertingV2ServerStart } from '@kbn/alerting-v2-plugin/server';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { asSpaceId } from '@kbn/core-spaces-common';
import { dayKey, NIGHTSHIFT_SOURCE_SO_TYPE, resolveDailyWindow } from '@kbn/nightshift-shared';
import { SIGNIFICANT_EVENTS_ALERT_SOURCE } from '@kbn/significant-events-schema';
import { UNIVERSAL_ALERT_SOURCE } from '../../common/automation_limits';
import {
  INVESTIGATION_QUOTA_GROUPS,
  isInvestigationQuotaReached,
} from '../../common/investigation_quotas';
import { createDecisionTreeStore } from '../decision_trees/store';
import {
  readInvestigationQuotaLedger,
  readInvestigationQuotaSettings,
} from '../lib/investigation_quotas/repository';
import type { NightshiftAutomationAttributes } from '../lib/automations/types';
import { createMemoryStore } from '../memory/register_memory';
import {
  NIGHTSHIFT_AUTOMATION_SO_TYPE,
  NIGHTSHIFT_CUSTOM_CONTEXT_SO_TYPE,
  NIGHTSHIFT_INVESTIGATION_QUOTA_LEDGER_SO_TYPE,
  NIGHTSHIFT_INVESTIGATION_QUOTA_SETTINGS_SO_TYPE,
  NIGHTSHIFT_SANDBOX_ALLOWLIST_SO_TYPE,
  type NightshiftCustomContextAttributes,
  type NightshiftSandboxAllowlistAttributes,
} from '../saved_objects';
import type { DetectionSnapshotContributor } from './detection_snapshot_event';
import type { DetectionSnapshotSources } from './detection_snapshot_task';

export const DETECTION_SNAPSHOT_SO_TYPES = [
  NIGHTSHIFT_AUTOMATION_SO_TYPE,
  NIGHTSHIFT_CUSTOM_CONTEXT_SO_TYPE,
  NIGHTSHIFT_SANDBOX_ALLOWLIST_SO_TYPE,
  NIGHTSHIFT_INVESTIGATION_QUOTA_SETTINGS_SO_TYPE,
  NIGHTSHIFT_INVESTIGATION_QUOTA_LEDGER_SO_TYPE,
  NIGHTSHIFT_SOURCE_SO_TYPE,
];

const ELIGIBLE_RULES_FILTER = 'kind: alert and enabled: true';
const AUTOMATIONS_PAGE_SIZE = 1000;

interface AlertActivityAggregations {
  significant_events: { alerts: { value: number } };
  external: { alerts: { value: number }; sources: { value: number } };
  connector_sources?: { buckets: Array<{ key: string }> };
}

export const createDetectionSnapshotSources = ({
  request,
  esClient,
  soRepository,
  listSpaceIds,
  alertingVTwo,
  actions,
  isMemoryEnabled,
  isDecisionTreesEnabled,
  contributor,
  logger,
}: {
  /** Carries the credentials the task was scheduled with; rules are read with them. */
  request: KibanaRequest;
  /** Internal user: the alert events, memory and saved objects indices are system indices. */
  esClient: ElasticsearchClient;
  /** Created with {@link DETECTION_SNAPSHOT_SO_TYPES} included. */
  soRepository: ISavedObjectsRepository;
  listSpaceIds: () => Promise<string[]>;
  alertingVTwo?: AlertingV2ServerStart;
  actions?: ActionsPluginStart;
  isMemoryEnabled: boolean;
  isDecisionTreesEnabled: boolean;
  contributor?: DetectionSnapshotContributor;
  logger: Logger;
}): DetectionSnapshotSources => ({
  listSpaceIds,

  listAutomations: async (spaceId) => {
    const finder = soRepository.createPointInTimeFinder<NightshiftAutomationAttributes>({
      type: NIGHTSHIFT_AUTOMATION_SO_TYPE,
      namespaces: [spaceId],
      perPage: AUTOMATIONS_PAGE_SIZE,
    });
    const automations: NightshiftAutomationAttributes[] = [];
    try {
      for await (const { saved_objects: savedObjects } of finder.find()) {
        automations.push(...savedObjects.map(({ attributes }) => attributes));
      }
    } finally {
      await finder.close();
    }
    return automations;
  },

  findEligibleRules: async (spaceId, { page, perPage }) => {
    if (!alertingVTwo) return { rules: [], total: 0 };
    const rulesClient = await alertingVTwo.getRulesClientWithRequestInSpace(
      request,
      asSpaceId(spaceId)
    );
    const { items, total } = await rulesClient.findRules({
      filter: ELIGIBLE_RULES_FILTER,
      page,
      perPage,
      sortField: 'name',
      sortOrder: 'asc',
    });
    return {
      rules: items.map(({ id, metadata: { name, tags } }) => ({ id, name, tags: tags ?? [] })),
      total,
    };
  },

  listConnectors: async (spaceId) => {
    if (!actions) return [];
    const connectors = await actions.getUnsecuredActionsClient().getAll(asSpaceId(spaceId));
    return connectors.map(({ actionTypeId, isInboundEventsEnabled }) => ({
      actionTypeId,
      isInboundEventsEnabled,
    }));
  },

  getAlertActivity: async (spaceId, connectorSources, signal) => {
    const alerts = { cardinality: { field: 'alert.id' } };
    const distinctConnectorSources = [...new Set(connectorSources)];
    const { aggregations } = await esClient.search<unknown, AlertActivityAggregations>(
      {
        index: ALERT_EVENTS_DATA_STREAM,
        size: 0,
        ignore_unavailable: true,
        // A shard failure must fail the space rather than report an undercount.
        allow_partial_search_results: false,
        query: {
          bool: {
            filter: [
              { term: { space_id: spaceId } },
              { range: { '@timestamp': { gte: 'now-24h' } } },
            ],
          },
        },
        aggs: {
          significant_events: {
            filter: { term: { source: SIGNIFICANT_EVENTS_ALERT_SOURCE } },
            aggs: { alerts },
          },
          external: {
            // Alerting v2 reserves `elastic.` for Elastic-produced events.
            filter: {
              bool: {
                must_not: [
                  { term: { source: UNIVERSAL_ALERT_SOURCE } },
                  { prefix: { source: 'elastic.' } },
                ],
              },
            },
            aggs: { alerts, sources: { cardinality: { field: 'source' } } },
          },
          ...(distinctConnectorSources.length > 0
            ? {
                connector_sources: {
                  terms: {
                    field: 'source',
                    include: distinctConnectorSources,
                    size: distinctConnectorSources.length,
                  },
                },
              }
            : {}),
        },
      },
      { signal }
    );
    return {
      activeConnectorSources: (aggregations?.connector_sources?.buckets ?? []).map(
        ({ key }) => key
      ),
      significant_events_24h: aggregations?.significant_events.alerts.value ?? 0,
      external_alerts_24h: aggregations?.external.alerts.value ?? 0,
      external_sources_active_24h: aggregations?.external.sources.value ?? 0,
    };
  },

  countMemoryPages: async (spaceId, signal) => {
    if (!isMemoryEnabled) return undefined;
    const { total } = await createMemoryStore({
      esClient,
      logger,
      spaceId,
      signal,
    }).listPaginated({
      filter: 'active',
      size: 1,
    });
    return total;
  },

  getSettings: async (spaceId, signal) => {
    const countSources = async (filter?: string) =>
      (
        await soRepository.find({
          type: NIGHTSHIFT_SOURCE_SO_TYPE,
          namespaces: [spaceId],
          perPage: 0,
          filter,
        })
      ).total;
    const date = dayKey(resolveDailyWindow());
    const [
      customContext,
      sandboxAllowlist,
      quotaSettings,
      quotaLedgers,
      decisionTrees,
      sourcesTotal,
      sourcesEnabled,
    ] = await Promise.all([
      soRepository.find<NightshiftCustomContextAttributes>({
        type: NIGHTSHIFT_CUSTOM_CONTEXT_SO_TYPE,
        namespaces: [spaceId],
        perPage: 1,
      }),
      soRepository.find<NightshiftSandboxAllowlistAttributes>({
        type: NIGHTSHIFT_SANDBOX_ALLOWLIST_SO_TYPE,
        namespaces: [spaceId],
        perPage: 1,
      }),
      readInvestigationQuotaSettings(soRepository),
      Promise.all(
        INVESTIGATION_QUOTA_GROUPS.map((group) =>
          readInvestigationQuotaLedger(soRepository, date, group)
        )
      ),
      isDecisionTreesEnabled
        ? createDecisionTreeStore({ esClient, logger, spaceId, signal })
            .list()
            .catch((error: Error) => {
              if (signal.aborted) throw error;
              logger.warn(`Failed to count decision trees in "${spaceId}": ${error.message}`);
              return undefined;
            })
        : undefined,
      countSources(),
      countSources(`${NIGHTSHIFT_SOURCE_SO_TYPE}.attributes.enabled: true`),
    ]);
    const { enabled, limits } = quotaSettings;
    return {
      custom_context_snippets: customContext.saved_objects[0]?.attributes.snippets.length ?? 0,
      sandbox_allowlist_hosts: sandboxAllowlist.saved_objects[0]?.attributes.hosts.length ?? 0,
      quota_enabled: enabled,
      ...(limits.automatic_investigation !== null
        ? { quota_limit_automatic: limits.automatic_investigation }
        : {}),
      ...(limits.manual_investigation !== null
        ? { quota_limit_manual: limits.manual_investigation }
        : {}),
      ...(limits.total_investigation !== null
        ? { quota_limit_total: limits.total_investigation }
        : {}),
      quota_limit_reached_today: INVESTIGATION_QUOTA_GROUPS.some((group, index) =>
        isInvestigationQuotaReached({
          enabled,
          limit: limits[group],
          count: quotaLedgers[index].count,
        })
      ),
      ...(decisionTrees ? { decision_trees: decisionTrees.length } : {}),
      nightshift_sources_total: sourcesTotal,
      nightshift_sources_enabled: sourcesEnabled,
    };
  },

  getKnowledgeCounts: async (spaceId, signal) => contributor?.({ spaceId, request, signal }),
});
