/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { RootSchema } from '@kbn/core/public';
import type { SecurityCellActionMetadata } from '../../../../../app/actions/types';

export enum AppEventTypes {
  CellActionClicked = 'Cell Action Clicked',
  BreadcrumbClicked = 'Breadcrumb Clicked',
  InvestigateActionClicked = 'Investigate Action Clicked',
}

interface ReportCellActionClickedParams {
  metadata: SecurityCellActionMetadata | undefined;
  displayName: string;
  actionId: string;
  fieldName: string;
}

interface ReportBreadcrumbClickedParams {
  title: string;
}

export type InvestigateActionEntryPoint =
  | 'row_action'
  | 'bulk_action'
  | 'document_flyout_take_action'
  | 'flyout_suppressed_alerts'
  | 'flyout_correlations'
  | 'flyout_prevalence'
  | 'entity_flyout_take_action'
  | 'entity_analytics_table_row'
  | 'entity_analytics_grid_row'
  | 'entity_anomalies_row_action'
  | 'investigation_guide'
  | 'attack_discovery_tab'
  | 'attack_details_summary_tab'
  | 'alerts_by_status'
  | 'alerts_by_rule'
  | 'threat_intelligence_indicator_table'
  | 'threat_intelligence_indicator_flyout'
  | 'ai_assistant_code_block';

interface ReportInvestigateActionClickedParams {
  entryPoint: InvestigateActionEntryPoint;
  scopeId?: string;
}

export interface AppTelemetryEventsMap {
  [AppEventTypes.CellActionClicked]: ReportCellActionClickedParams;
  [AppEventTypes.BreadcrumbClicked]: ReportBreadcrumbClickedParams;
  [AppEventTypes.InvestigateActionClicked]: ReportInvestigateActionClickedParams;
}

export interface AppTelemetryEvent {
  eventType: AppEventTypes;
  schema: RootSchema<AppTelemetryEventsMap[AppEventTypes]>;
}
