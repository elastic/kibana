/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import { OBSERVABILITY_RULE_TYPE_IDS_WITH_SUPPORTED_STACK_RULE_TYPES } from '@kbn/observability-shared-plugin/common';
import { findClassicAlerts } from '@kbn/alerting-v2-episodes-ui/classic_alerts/apis/rac_find';

/**
 * Whether the space holds any classic Observability alert the user can read, through the
 * alerts-authorized RAC find route (no rules privilege involved).
 */
export const hasClassicObservabilityAlerts = async ({
  http,
}: {
  http: HttpStart;
}): Promise<boolean> => {
  const { hits } = await findClassicAlerts(http, {
    rule_type_ids: OBSERVABILITY_RULE_TYPE_IDS_WITH_SUPPORTED_STACK_RULE_TYPES,
    query: { match_all: {} },
    size: 1,
    track_total_hits: false,
    _source: false,
  });

  return hits.hits.length > 0;
};
