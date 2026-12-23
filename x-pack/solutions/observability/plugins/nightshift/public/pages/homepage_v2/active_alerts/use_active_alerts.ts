/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import { useQuery, useQueryClient } from '@kbn/react-query';
import {
  ALERT_DURATION,
  ALERT_GROUPING,
  ALERT_INSTANCE_ID,
  ALERT_REASON,
  ALERT_RULE_NAME,
  ALERT_SEVERITY,
  ALERT_START,
  ALERT_STATUS,
  ALERT_STATUS_ACTIVE,
  ALERT_UUID,
  OBSERVABILITY_RULE_TYPE_IDS,
  STACK_RULE_TYPE_IDS_SUPPORTED_BY_OBSERVABILITY,
} from '@kbn/rule-data-utils';
import { useKibana } from '../../../hooks/use_kibana';
import {
  buildClassicKqlFilter,
  durationUsToMs,
  getClassicGrouping,
  type AlertGrouping,
} from './active_alert_fields';
import { fetchActiveV2Alerts } from './fetch_active_v2_alerts';

const DEFAULT_SPACE_ID = 'default';

/** The authorized RAC alerts search, so Kibana alerting RBAC decides what the user sees. */
const RAC_ALERTS_FIND_PATH = '/internal/rac/alerts/find';

/** The rule types an alert investigation can resolve (`alert_snapshot.ts` on the server). */
const INVESTIGABLE_RULE_TYPE_IDS = [
  ...OBSERVABILITY_RULE_TYPE_IDS,
  ...STACK_RULE_TYPE_IDS_SUPPORTED_BY_OBSERVABILITY,
];

const ACTIVE_ALERTS_PAGE_SIZE = 20;

const REFETCH_INTERVAL_MS = 60_000;

export const HOMEPAGE_V2_ACTIVE_ALERTS_QUERY_KEY = ['nightshift.homepageV2.activeAlerts'] as const;

export interface ActiveAlert {
  /**
   * The id an `alert` investigation subject takes: `kibana.alert.uuid` for a classic alert, the
   * `episode.id` for an alerting v2 alert.
   */
  id: string;
  family: 'classic' | 'v2';
  ruleName?: string;
  reason?: string;
  severity?: string;
  startedAt?: string;
  /** How long the alert has been active, when known. */
  durationMs?: number;
  /** The group the alert is for, such as `service.name: checkout`. */
  grouping: AlertGrouping;
}

interface RacFindResponse {
  hits: {
    total?: number | { value: number };
    hits: Array<{ _source?: Record<string, unknown> }>;
  };
}

interface ActiveAlertsResult {
  alerts: ActiveAlert[];
  /** How many active alerts match, when every source could say; a floor when `isTotalApproximate`. */
  total: number;
  isTotalApproximate: boolean;
}

const asString = (value: unknown): string | undefined => {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first : undefined;
};

const toActiveAlert = (source: Record<string, unknown>): ActiveAlert | undefined => {
  const id = asString(source[ALERT_UUID]);
  if (!id) {
    return undefined;
  }
  return {
    id,
    family: 'classic',
    ruleName: asString(source[ALERT_RULE_NAME]),
    reason: asString(source[ALERT_REASON]),
    severity: asString(source[ALERT_SEVERITY]),
    startedAt: asString(source[ALERT_START]),
    durationMs: durationUsToMs(source[ALERT_DURATION]),
    grouping: getClassicGrouping(source),
  };
};

const fetchActiveClassicAlerts = async (
  http: HttpStart,
  queryString: string | undefined,
  signal?: AbortSignal
): Promise<{ alerts: ActiveAlert[]; total: number }> => {
  const kqlFilter = buildClassicKqlFilter(queryString);
  const response = await http.post<RacFindResponse>(RAC_ALERTS_FIND_PATH, {
    body: JSON.stringify({
      rule_type_ids: INVESTIGABLE_RULE_TYPE_IDS,
      query: {
        bool: {
          filter: [
            { term: { [ALERT_STATUS]: ALERT_STATUS_ACTIVE } },
            ...(kqlFilter ? [kqlFilter] : []),
          ],
        },
      },
      sort: [{ [ALERT_START]: { order: 'desc' } }],
      size: ACTIVE_ALERTS_PAGE_SIZE,
      track_total_hits: true,
      _source: [
        ALERT_UUID,
        ALERT_RULE_NAME,
        ALERT_REASON,
        ALERT_SEVERITY,
        ALERT_START,
        ALERT_DURATION,
        ALERT_GROUPING,
        ALERT_INSTANCE_ID,
      ],
    }),
    signal,
  });
  const alerts = response.hits.hits.flatMap(({ _source: source }) => {
    const alert = source ? toActiveAlert(source) : undefined;
    return alert ? [alert] : [];
  });
  const { total } = response.hits;
  return { alerts, total: (typeof total === 'number' ? total : total?.value) ?? alerts.length };
};

const byNewestStart = (a: ActiveAlert, b: ActiveAlert): number =>
  (b.startedAt ?? '').localeCompare(a.startedAt ?? '');

/**
 * The most recently started active alerts Nightshift can investigate, from both classic alerting
 * and alerting v2, newest first. `queryString` is KQL, applied to both; a field only one of them
 * has leaves the other empty. Pass only a query that parses (`validateKql`).
 */
export const useActiveAlerts = (queryString?: string) => {
  const {
    http,
    data: { search },
    spaces,
  } = useKibana().services;
  const queryClient = useQueryClient();
  const trimmedQuery = queryString?.trim() ?? '';
  const queryKey = [...HOMEPAGE_V2_ACTIVE_ALERTS_QUERY_KEY, http.basePath.get(), trimmedQuery];

  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<ActiveAlertsResult> => {
      const spaceId = (await spaces?.getActiveSpace())?.id ?? DEFAULT_SPACE_ID;
      const [classic, v2] = await Promise.all([
        fetchActiveClassicAlerts(http, trimmedQuery, signal),
        // Alerting v2 is optional here: its indices do not exist until a v2 rule has run, and the
        // user may not be able to read them. Either way the classic alerts still show.
        fetchActiveV2Alerts({
          http,
          search,
          spaceId,
          queryString: trimmedQuery,
          signal,
        }).catch(() => ({ alerts: [] as ActiveAlert[], isTruncated: false })),
      ]);
      return {
        alerts: [...classic.alerts, ...v2.alerts]
          .sort(byNewestStart)
          .slice(0, ACTIVE_ALERTS_PAGE_SIZE),
        // v2 has no cheap total, so its share is what the scan read: a floor when it was full.
        total: classic.total + v2.alerts.length,
        isTotalApproximate: v2.isTruncated,
      };
    },
    select: (result) => result.alerts,
    refetchInterval: REFETCH_INTERVAL_MS,
    retry: false,
    // Typing in the search bar swaps the list, so keep the last one on screen meanwhile.
    keepPreviousData: true,
  });

  return {
    ...query,
    totals: queryClient.getQueryData<ActiveAlertsResult>(queryKey),
  };
};
