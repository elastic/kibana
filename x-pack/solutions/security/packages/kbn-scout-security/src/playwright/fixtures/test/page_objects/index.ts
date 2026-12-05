/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PageObjects, ScoutPage, ScoutTestConfig } from '@kbn/scout';
import { createLazyPageObject } from '@kbn/scout';
import { AddExceptionFlyoutPage } from './add_exception_flyout';
import { AIValueReportPage } from './ai_value_report';
import { AlertsTablePage } from './alerts_table';
import { AgentBuilderPage } from './agent_builder';
import { AlertDetailsRightPanelPage } from './alert_details_right_panel';
import { EntityAnalyticsManagementPage } from './entity_analytics_management';
import { EntityAnalyticsHomePage } from './entity_analytics_home_page';
import { CspmIntegrationPage } from './cspm_integration_page';
import { TimelinePage } from './timeline';
import { DetectionsAttackDiscoveryPage } from './detections_attack_discovery';
import { EsqlRuleFormPage } from './esql_rule_form_page';
import { RuleCreateWizardPage } from './rule_create_wizard';
import { RuleDetailsPage } from './rule_details_page';
import { RulesManagementPage } from './rules_management_page';
import { ThreatMatchRuleCreatePage } from './threat_match_rule_create_page';
import { AttackDetailsRightPanelPage } from './attack_details_right_panel';
import { ServerlessProjectChromePage } from './serverless_project_chrome_page';
import { GraphFlyoutPage } from './graph_flyout_page';
import { DocumentFlyout } from './flyout_v2/document/main/document_flyout';
import { AttackFlyout } from './flyout_v2/attack/main/attack_flyout';
import { RuleFlyout } from './flyout_v2/rule/rule_flyout';
import { NetworkFlyout } from './flyout_v2/network/network_flyout';
import { HostFlyout } from './flyout_v2/entity/host_flyout';
import { UserFlyout } from './flyout_v2/entity/user_flyout';
import { ServiceFlyout } from './flyout_v2/entity/service_flyout';
import { GenericFlyout } from './flyout_v2/entity/generic_flyout';
import { EntityStoreContent } from './flyout_v2/entity/entity_store_content';
import { CspFindingFlyouts } from './flyout_v2/csp/csp_finding_flyouts';
import { FlyoutSettings } from './flyout_v2/shared/flyout_settings';
import { IocFlyout } from './flyout_v2/ioc/ioc_flyout';
import { CorrelationsTool } from './flyout_v2/document/tools/correlations_tool';
import { PrevalenceTool } from './flyout_v2/document/tools/prevalence_tool';
import { ThreatIntelligenceTool } from './flyout_v2/document/tools/threat_intelligence_tool';
import { AnalyzerTool } from './flyout_v2/document/tools/analyzer_tool';
import { ResponseTool } from './flyout_v2/document/tools/response_tool';
import { EntityFlyoutAnomaliesPage } from './entity_flyout_anomalies_page';
import { CoverageOverviewPage } from './coverage_overview';
import { SecurityOverviewPage } from './security_overview_page';
import { RuleEditPage } from './rule_edit_page';
import { WatchlistEditFlyout } from './watchlist_edit_flyout';
import { OnboardingPage } from './onboarding_page';

export type { EsqlRuleFormPage } from './esql_rule_form_page';
export type { RuleCreateWizardPage } from './rule_create_wizard';
export type { RuleDetailsPage } from './rule_details_page';
export type { RulesManagementPage } from './rules_management_page';
export type { ThreatMatchRuleCreatePage } from './threat_match_rule_create_page';
export { AddExceptionButtonType } from './add_exception_flyout';

export interface SecurityPageObjects extends PageObjects {
  addExceptionFlyoutPage: AddExceptionFlyoutPage;
  aiValueReportPage: AIValueReportPage;
  alertsTablePage: AlertsTablePage;
  agentBuilderPage: AgentBuilderPage;
  alertDetailsRightPanelPage: AlertDetailsRightPanelPage;
  entityAnalyticsManagementPage: EntityAnalyticsManagementPage;
  /** New Entity Analytics home page — Needs attention tiles and entities grid (behind the useNewEntityAnalyticsPage flag). */
  entityAnalyticsHomePage: EntityAnalyticsHomePage;
  cspmIntegrationPage: CspmIntegrationPage;
  timelinePage: TimelinePage;
  detectionsAttackDiscoveryPage: DetectionsAttackDiscoveryPage;
  /** Custom query rule create wizard — Define → About → Schedule → Actions. */
  ruleCreateWizard: RuleCreateWizardPage;
  /** ES|QL rule creation — ES|QL query bar of the Define step and the ES|QL fields of the About step. */
  esqlRuleForm: EsqlRuleFormPage;
  /** Detection rules management page: rules table, row actions and bulk actions. */
  rulesManagementPage: RulesManagementPage;
  /** Rule details page: about/definition/schedule sections, execution status and alerts tab. */
  ruleDetailsPage: RuleDetailsPage;
  /** Indicator match (threat match) rule creation page — threat index and field mapping controls. */
  threatMatchRuleCreatePage: ThreatMatchRuleCreatePage;
  attackDetailsRightPanelPage: AttackDetailsRightPanelPage;
  serverlessProjectChromePage: ServerlessProjectChromePage;
  /** Graph tool of the v2 document flyout (alert / event), opened from the graph preview. */
  graphFlyoutPage: GraphFlyoutPage;
  /** v2 document flyout (alert / event) — opened from the alerts table or Timeline. */
  documentFlyout: DocumentFlyout;
  /** v2 attack flyout (attack discovery document) and its correlations / entities tools. */
  attackFlyout: AttackFlyout;
  /** v2 rule flyout — opened from the alerts table rule column or the document flyout About section. */
  ruleFlyout: RuleFlyout;
  /** v2 network flyout — opened from an IP value (alerts table source.ip cell / document flyout IP field). */
  networkFlyout: NetworkFlyout;
  /** v2 host entity flyout — opened from a host.name value (alerts table host cell / document flyout entities section). */
  hostFlyout: HostFlyout;
  /** v2 user entity flyout — opened from a user.name value (alerts table user cell / document flyout entities section). */
  userFlyout: UserFlyout;
  serviceFlyout: ServiceFlyout;
  /** v2 generic entity flyout — an entity store v2 record that isn't a host, user or service. */
  genericFlyout: GenericFlyout;
  /** Entity store v2 content of the host, user and service flyouts (summary grid, tabs). */
  entityStoreContent: EntityStoreContent;
  /** v2 CSP misconfiguration and vulnerability finding flyouts, and the entity tools that open them. */
  cspFindingFlyouts: CspFindingFlyouts;
  flyoutSettings: FlyoutSettings;
  iocFlyout: IocFlyout;
  /** Correlations tool overlay inside the flyout v2 document flyout. */
  correlationsTool: CorrelationsTool;
  /** Prevalence tool overlay inside the flyout v2 document flyout. */
  prevalenceTool: PrevalenceTool;
  /** Threat intelligence tool overlay inside the flyout v2 document flyout. */
  threatIntelligenceTool: ThreatIntelligenceTool;
  /** Analyzer tool overlay (resolver process-tree graph) inside the flyout v2 document flyout. */
  analyzerTool: AnalyzerTool;
  /** Response section and details inside the flyout v2 document overview. */
  responseTool: ResponseTool;
  /** Entity flyout anomalies section and tab — requires entityAnalyticsAnomalyDetails feature flag. */
  entityFlyoutAnomaliesPage: EntityFlyoutAnomaliesPage;
  /** MITRE ATT&CK coverage overview dashboard — rule coverage matrix. */
  coverageOverviewPage: CoverageOverviewPage;
  /** Security Overview page — threat intelligence panel. */
  securityOverviewPage: SecurityOverviewPage;
  /** Detection rule edit page — save flow and the save-with-warnings confirmation modal. */
  ruleEditPage: RuleEditPage;
  /** Watchlist create / edit flyout — opened from the Watchlists tab of the Entity analytics management page. */
  watchlistEditFlyout: WatchlistEditFlyout;
  /** Get started page — the "Add data with integrations" card: grid, collection tiles and chooser. */
  onboardingPage: OnboardingPage;
}

export function extendPageObjects(
  pageObjects: PageObjects,
  page: ScoutPage,
  config: ScoutTestConfig
): SecurityPageObjects {
  return {
    ...pageObjects,
    addExceptionFlyoutPage: createLazyPageObject(AddExceptionFlyoutPage, page),
    aiValueReportPage: createLazyPageObject(AIValueReportPage, page),
    alertsTablePage: createLazyPageObject(AlertsTablePage, page),
    agentBuilderPage: createLazyPageObject(AgentBuilderPage, page),
    alertDetailsRightPanelPage: createLazyPageObject(AlertDetailsRightPanelPage, page),
    entityAnalyticsManagementPage: createLazyPageObject(EntityAnalyticsManagementPage, page),
    entityAnalyticsHomePage: createLazyPageObject(EntityAnalyticsHomePage, page),
    cspmIntegrationPage: createLazyPageObject(CspmIntegrationPage, page),
    timelinePage: createLazyPageObject(TimelinePage, page),
    detectionsAttackDiscoveryPage: createLazyPageObject(
      DetectionsAttackDiscoveryPage,
      page,
      config
    ),
    ruleCreateWizard: createLazyPageObject(RuleCreateWizardPage, page),
    esqlRuleForm: createLazyPageObject(EsqlRuleFormPage, page),
    rulesManagementPage: createLazyPageObject(RulesManagementPage, page),
    ruleDetailsPage: createLazyPageObject(RuleDetailsPage, page),
    threatMatchRuleCreatePage: createLazyPageObject(ThreatMatchRuleCreatePage, page),
    attackDetailsRightPanelPage: createLazyPageObject(AttackDetailsRightPanelPage, page),
    serverlessProjectChromePage: createLazyPageObject(ServerlessProjectChromePage, page),
    graphFlyoutPage: createLazyPageObject(GraphFlyoutPage, page),
    documentFlyout: createLazyPageObject(DocumentFlyout, page),
    attackFlyout: createLazyPageObject(AttackFlyout, page),
    ruleFlyout: createLazyPageObject(RuleFlyout, page),
    networkFlyout: createLazyPageObject(NetworkFlyout, page),
    hostFlyout: createLazyPageObject(HostFlyout, page),
    userFlyout: createLazyPageObject(UserFlyout, page),
    serviceFlyout: createLazyPageObject(ServiceFlyout, page),
    genericFlyout: createLazyPageObject(GenericFlyout, page),
    entityStoreContent: createLazyPageObject(EntityStoreContent, page),
    cspFindingFlyouts: createLazyPageObject(CspFindingFlyouts, page),
    flyoutSettings: createLazyPageObject(FlyoutSettings, page),
    iocFlyout: createLazyPageObject(IocFlyout, page),
    correlationsTool: createLazyPageObject(CorrelationsTool, page),
    prevalenceTool: createLazyPageObject(PrevalenceTool, page),
    threatIntelligenceTool: createLazyPageObject(ThreatIntelligenceTool, page),
    analyzerTool: createLazyPageObject(AnalyzerTool, page),
    responseTool: createLazyPageObject(ResponseTool, page),
    entityFlyoutAnomaliesPage: createLazyPageObject(EntityFlyoutAnomaliesPage, page),
    coverageOverviewPage: createLazyPageObject(CoverageOverviewPage, page),
    securityOverviewPage: createLazyPageObject(SecurityOverviewPage, page),
    ruleEditPage: createLazyPageObject(RuleEditPage, page),
    watchlistEditFlyout: createLazyPageObject(WatchlistEditFlyout, page),
    onboardingPage: createLazyPageObject(OnboardingPage, page),
  };
}
