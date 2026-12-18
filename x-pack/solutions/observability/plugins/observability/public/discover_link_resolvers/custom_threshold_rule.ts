/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertDiscoverLinkResolver } from '@kbn/alerting-v2-plugin/public';
import { ALERT_GROUPING } from '@kbn/rule-data-utils';
import { getViewInAppLocatorParams } from '../../common/custom_threshold_rule/get_view_in_app_url';
import { getDataViewId } from '../../common/custom_threshold_rule/helpers/get_data_view_id';
import { getGroupsFromGroupingObject } from '../../common/custom_threshold_rule/helpers/get_group';
import type {
  CustomThresholdExpressionMetric,
  SearchConfigurationWithExtractedReferenceType,
} from '../../common/custom_threshold_rule/types';
import { getAlertRuleParams } from './get_alert_rule_params';

interface CustomThresholdRuleParams {
  searchConfiguration?: SearchConfigurationWithExtractedReferenceType;
  criteria?: unknown;
}

interface SnapshotCriterion {
  metrics?: CustomThresholdExpressionMetric[];
}

const toCriteria = (criteria: unknown): SnapshotCriterion[] => {
  if (Array.isArray(criteria)) {
    return criteria as SnapshotCriterion[];
  }
  return criteria ? [criteria as SnapshotCriterion] : [];
};

/** Opens the rule's data view with its query, the alert group, and the metric filters. */
export const resolveCustomThresholdTarget: AlertDiscoverLinkResolver = (alert) => {
  const { searchConfiguration, criteria } = getAlertRuleParams<CustomThresholdRuleParams>(alert);
  if (!searchConfiguration) return undefined;

  const { dataViewId, dataViewSpec, query, filters } = getViewInAppLocatorParams({
    dataViewId: getDataViewId(searchConfiguration),
    groups: getGroupsFromGroupingObject(alert[ALERT_GROUPING]),
    metrics: toCriteria(criteria).flatMap((criterion) => criterion.metrics ?? []),
    searchConfiguration,
  });

  return { locatorParams: { dataViewId, dataViewSpec, query, filters } };
};
