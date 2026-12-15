/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, getPlaywrightTagsFor } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

// Local servers only: the exact feature set depends on the license and on which plugins the
// deployment enables, so this assertion does not hold on Cloud.
apiTest.describe(
  'GET /api/features with trial license',
  { tag: getPlaywrightTagsFor('stateful', 'classic', 'local') },
  () => {
    apiTest('returns the full feature set', async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForAdmin();
      const response = await apiClient.get<Array<{ id: string }>>('/api/features', {
        headers: apiKeyHeader,
      });

      expect(response).toHaveStatusCode(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.map(({ id }) => id).sort()).toStrictEqual(
        [
          'discover_v2',
          'visualize_v2',
          'dashboard_v2',
          'dataQuality',
          'dev_tools',
          'actions',
          'anonymization',
          'agentBuilder',
          'agentBuilderSml',
          'contextEngine',
          'alerting_v2_action_policies',
          'alerting_v2_alerts',
          'alerting_v2_execution_history',
          'alerting_v2_rules',
          'enterpriseSearch',
          'enterpriseSearchApplications',
          'enterpriseSearchAnalytics',
          'filesManagement',
          'filesSharedImage',
          'advancedSettings',
          'indexPatterns',
          'graph',
          'monitoring',
          'observabilityAIAssistant',
          'observabilityAlerts',
          'observabilityCasesV3',
          'savedObjectsManagement',
          'savedQueryManagement',
          'savedObjectsTagging',
          'ml',
          'apm',
          'digital_experience',
          'automatic_import',
          'stackAlerts',
          'stackAlertsOnly',
          'canvas',
          'generalCasesV3',
          'infrastructure',
          'logs',
          'maintenanceWindow',
          'manageReporting',
          'reportingLegacy',
          'maps_v2',
          'osquery',
          'rulesSettings',
          'queryActivity',
          'uptime',
          'searchInferenceEndpoints',
          'searchSynonyms',
          'searchQueryRules',
          'siemV5',
          'slo',
          'streams',
          'nightshift',
          'profiling',
          'proposals',
          'agenticInvestigations',
          'alertzero',
          'securitySolutionAssistant',
          'securitySolutionAttackDiscovery',
          'securitySolutionCasesV3',
          'securitySolutionTimeline',
          'securitySolutionNotes',
          'securitySolutionRulesV4',
          'securitySolutionAlertsV1',
          'securitySolutionSiemMigrations',
          'workflowsManagement',
          'fleet',
          'fleetv2',
          'cloudConnect',
        ].sort()
      );
    });
  }
);
