/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest as baseApiTest } from '@kbn/scout';
import {
  buildAlertingApiServices,
  type AlertingApiServicesFixture,
} from '../../alerting_api_services';

export type { AlertingApiServices, AlertingApiServicesFixture } from '../../alerting_api_services';
export { buildAlertingApiServices } from '../../alerting_api_services';

export const apiTest = baseApiTest.extend<{}, { apiServices: AlertingApiServicesFixture }>({
  apiServices: [
    async (
      { apiServices, esClient, kbnClient, log, config, requestAuth },
      use: (extendedApiServices: AlertingApiServicesFixture) => Promise<void>
    ) => {
      const extendedApiServices: AlertingApiServicesFixture = {
        ...apiServices,
        alertingV2: buildAlertingApiServices({
          esClient,
          kbnClient,
          log,
          config,
          requestAuth,
        }),
      };
      await use(extendedApiServices);
    },
    { scope: 'worker' },
  ],
});

export {
  ALL_ROLE,
  NO_ACCESS_ROLE,
  READ_ROLE,
  ALERTING_V2_RULES_ALL_ROLE,
  ALERTING_V2_RULES_READ_ROLE,
  ALERTING_V2_ALERTS_ALL_ROLE,
  ALERTING_V2_ALERTS_AND_CONNECTORS_ALL_ROLE,
  ALERTING_V2_ALERTS_READ_ROLE,
  ALERTING_V2_ALERTS_MINIMAL_ALL_ROLE,
  ALERTING_V2_ACTION_POLICIES_ALL_ROLE,
  ALERTING_V2_ACTION_POLICIES_READ_ROLE,
  ALERTING_V2_ACTION_POLICIES_READ_AND_WORKFLOW_EXECUTE_ROLE,
  ALERTING_V2_ACTION_POLICIES_ALL_AND_RULES_READ_ROLE,
  ALERTING_V2_ACTION_POLICY_DISPATCH_ROLE,
  ALERTING_V2_ACTION_POLICY_CONNECTOR_DISPATCH_ROLE,
  ALERTING_V2_EXECUTION_HISTORY_ALL_ROLE,
  ALERTING_V2_EXECUTION_HISTORY_READ_ROLE,
} from '../../roles';
export {
  buildAlertEvent,
  buildExternalAlertEvent,
  buildGroupHash,
  buildSeriesId,
  buildCreateRuleData,
  buildCreateActionPolicyData,
  buildExternalSourceAttributes,
  buildCreateExternalSourceData,
  buildRuleTemplateData,
  buildV1RuleTemplateAttributes,
  buildWorkflowYaml,
  buildHttpConnectorWorkflowYaml,
  buildDefaultEmailWorkflowYaml,
  getSnoozeDate,
} from '../../builders';
export {
  getActionPolicyUrl,
  getExternalSourceUrl,
  getListExternalSourcesUrl,
  getSnoozeSeriesActionUrl,
  getUnsnoozeSeriesActionUrl,
  getTagEpisodeActionUrl,
  getAckEpisodeActionUrl,
  getUnackEpisodeActionUrl,
  getAssignEpisodeActionUrl,
  getActivateEpisodeActionUrl,
  getDeactivateEpisodeActionUrl,
  getRuleUrl,
  getRunRuleUrl,
  getEnableRuleUrl,
  getDisableRuleUrl,
  getBulkRulesUrl,
  BULK_SNOOZE_SERIES_ACTION_URL,
  BULK_UNSNOOZE_SERIES_ACTION_URL,
  BULK_TAG_EPISODE_ACTION_URL,
  BULK_ACK_EPISODE_ACTION_URL,
  BULK_UNACK_EPISODE_ACTION_URL,
  BULK_ASSIGN_EPISODE_ACTION_URL,
  BULK_ACTIVATE_EPISODE_ACTION_URL,
  BULK_DEACTIVATE_EPISODE_ACTION_URL,
  getBulkDeleteActionPoliciesUrl,
  getBulkEnableActionPoliciesUrl,
  getBulkDisableActionPoliciesUrl,
  getBulkSnoozeActionPoliciesUrl,
  getBulkUnsnoozeActionPoliciesUrl,
  getBulkUpdateApiKeyActionPoliciesUrl,
  getDisableActionPolicyUrl,
  getEnableActionPolicyUrl,
  getListActionPoliciesUrl,
  getSnoozeActionPolicyUrl,
  getUnsnoozeActionPolicyUrl,
  getUpdateActionPolicyApiKeyUrl,
  getListExecutionHistoryUrl,
  listRuleExecutionsUrl,
  getFindRuleTemplatesUrl,
  getRuleTemplateTagsUrl,
  getRuleTemplateUrl,
  getInstallRuleTemplateUrl,
  getAlertDeletionPreviewUrl,
  getAlertDeletionUrl,
  getAlertDeletionLastRunUrl,
  getConnectorUrl,
  getConnectorsUrl,
} from '../../urls';
export {
  ACTION_POLICY_PER_PAGE_MAX,
  ACTION_POLICY_SEARCH_MAX_LENGTH,
  MAX_PER_PAGE,
  RULE_TEMPLATE_PER_PAGE_MAX,
  RULE_TEMPLATE_TAGS_MAX_COUNT,
} from '../../constants';
export * as testData from '../../constants';
export { findNullPaths } from '../../saved_object_assertions';
