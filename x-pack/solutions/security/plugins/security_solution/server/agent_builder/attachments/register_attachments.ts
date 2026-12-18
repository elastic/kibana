/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { MlPluginSetup } from '@kbn/ml-plugin/server';
import type { ExperimentalFeatures } from '../../../common';
import type { SecuritySolutionPluginCoreSetupDependencies } from '../../plugin_contract';
import { createRuleAttachmentType } from './rule';
import { createAlertAttachmentType } from './alert';
import { createBulkAlertsAttachmentType } from './alerts';
import { createEntityAttachmentType } from './entity';
import { createEntityAnalyticsDashboardAttachmentType } from './entity_analytics_dashboard';
import { createEntityAnalyticsAiBriefAttachmentType } from './entity_analytics_ai_brief';
import { createEntityGraphAttachmentType } from './entity_graph';
import { createEntityRiskScoreHistoryAttachmentType } from './entity_risk_score_history';
import { createExceptionAttachmentType } from './exception';
import { createInvestigationIocsAttachmentType } from './investigation_iocs';
import { createInvestigationTimelineAttachmentType } from './investigation_timeline';
import { createSiemReadinessAttachmentType } from './siem_readiness';
import { createRulePreviewAttachmentType, getRulePreviewAlertCount } from './rule_preview';
import { createRuleMigrationItemsAttachmentType } from './rule_migration_items';
import { createCreateRuleMigrationAttachmentType } from './create_rule_migration';
import { SIEM_READINESS_AGENT_BUILDER_ENABLED } from '../siem_readiness_feature_flag';

/**
 * Registers all security agent builder attachments with the agentBuilder plugin.
 *
 * The `security.rule.preview` attachment is gated behind
 * `experimentalFeatures.rulePreviewAttachmentEnabled` so it stays dark until explicitly enabled
 * per environment.
 */
export const registerAttachments = async (
  agentBuilder: AgentBuilderPluginSetup,
  core: SecuritySolutionPluginCoreSetupDependencies,
  logger: Logger,
  experimentalFeatures: ExperimentalFeatures,
  kibanaVersion: string,
  ml?: MlPluginSetup
) => {
  agentBuilder.attachments.registerType(createAlertAttachmentType());
  agentBuilder.attachments.registerType(createBulkAlertsAttachmentType(core, logger));
  agentBuilder.attachments.registerType(createEntityAttachmentType());
  agentBuilder.attachments.registerType(createEntityAnalyticsDashboardAttachmentType());
  agentBuilder.attachments.registerType(
    createEntityAnalyticsAiBriefAttachmentType({
      core,
      logger,
      experimentalFeatures,
      kibanaVersion,
      ml,
    })
  );
  agentBuilder.attachments.registerType(createEntityGraphAttachmentType());
  if (experimentalFeatures.riskScoreHistoryEnabled) {
    agentBuilder.attachments.registerType(createEntityRiskScoreHistoryAttachmentType());
  }
  agentBuilder.attachments.registerType(createExceptionAttachmentType());
  if (experimentalFeatures.endpointForensicAnalysisSkill) {
    agentBuilder.attachments.registerType(createInvestigationTimelineAttachmentType());
    agentBuilder.attachments.registerType(createInvestigationIocsAttachmentType());
  }
  agentBuilder.attachments.registerType(createRuleAttachmentType(core, logger));
  if (SIEM_READINESS_AGENT_BUILDER_ENABLED) {
    agentBuilder.attachments.registerType(createSiemReadinessAttachmentType());
  }

  if (
    !experimentalFeatures.siemMigrationsDisabled &&
    experimentalFeatures.siemRuleMigrationsAgentBuilderEnabled
  ) {
    agentBuilder.attachments.registerType(createRuleMigrationItemsAttachmentType());
    agentBuilder.attachments.registerType(
      createCreateRuleMigrationAttachmentType({ core, logger })
    );
  }

  if (experimentalFeatures.rulePreviewAttachmentEnabled) {
    agentBuilder.attachments.registerType(
      createRulePreviewAttachmentType({
        getAlertCount: async ({ previewId, request, spaceId }) => {
          const [coreStart] = await core.getStartServices();

          return getRulePreviewAlertCount({
            esClient: coreStart.elasticsearch.client.asScoped(request, {
              projectRouting: 'space',
            }).asCurrentUser,
            previewId,
            spaceId,
          });
        },
      })
    );
  }
};
