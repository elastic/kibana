/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useEffect } from 'react';
import { useQueryAlerts } from '../../../../detections/containers/detection_engine/alerts/use_query';
import { fetchQueryAlerts } from '../../../../detections/containers/detection_engine/alerts/api';
import { ALERTS_QUERY_NAMES } from '../../../../detections/containers/detection_engine/alerts/constants';

const SOURCE_EVENT_FIELD = 'kibana.alert.original_event.id';
const SESSION_FIELD = 'process.entry_leader.entity_id';
const ANCESTRY_FIELD = 'kibana.alert.ancestors.id';

/** Upper bound of the distinct values looked at per field. */
const MAX_BUCKETS = 1000;

interface SharedValueAggregation {
  buckets?: Array<{ doc_count: number }>;
}

interface AttackCorrelationsAggregations {
  by_source_event?: SharedValueAggregation;
  by_session?: SharedValueAggregation;
  by_ancestry?: SharedValueAggregation;
}

export interface UseAttackCorrelationsCountsResult {
  /** Alerts of the attack that come from a source event shared with another alert of the attack. */
  alertsRelatedBySourceEvent: number;
  /** Alerts of the attack that ran in a session shared with another alert of the attack. */
  alertsRelatedBySession: number;
  /** Alerts of the attack that descend from an ancestor shared with another alert of the attack. */
  alertsRelatedByAncestry: number;
  loading: boolean;
  error: boolean;
}

const sharedValueAggregation = (field: string) => ({
  terms: { field, size: MAX_BUCKETS, min_doc_count: 2 },
});

const countAlerts = (aggregation?: SharedValueAggregation): number =>
  (aggregation?.buckets ?? []).reduce((total, bucket) => total + bucket.doc_count, 0);

/**
 * Hook that returns how many alerts of the current attack are correlated with another alert of the
 * same attack: by source event, by session and by ancestry. An alert is counted when the value of
 * the field (source event id, session entity id, ancestor id) is shared with at least one other
 * alert of the attack.
 */
export const useAttackCorrelationsCounts = (
  alertIds: string[]
): UseAttackCorrelationsCountsResult => {
  const query = useMemo(
    () => ({
      query: { ids: { values: alertIds } },
      size: 0,
      aggs: {
        by_source_event: sharedValueAggregation(SOURCE_EVENT_FIELD),
        by_session: sharedValueAggregation(SESSION_FIELD),
        by_ancestry: sharedValueAggregation(ANCESTRY_FIELD),
      },
    }),
    [alertIds]
  );

  const { loading, data, setQuery } = useQueryAlerts<unknown, AttackCorrelationsAggregations>({
    fetchMethod: fetchQueryAlerts,
    query,
    skip: alertIds.length === 0,
    queryName: ALERTS_QUERY_NAMES.ATTACK_CORRELATIONS_COUNTS,
  });

  useEffect(() => {
    setQuery(query);
  }, [query, setQuery]);

  return useMemo(
    () => ({
      alertsRelatedBySourceEvent: countAlerts(data?.aggregations?.by_source_event),
      alertsRelatedBySession: countAlerts(data?.aggregations?.by_session),
      alertsRelatedByAncestry: countAlerts(data?.aggregations?.by_ancestry),
      loading,
      error: !loading && data === null && alertIds.length > 0,
    }),
    [data, loading, alertIds.length]
  );
};
