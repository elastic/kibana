/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionsPublicPluginSetup } from '@kbn/actions-plugin/public';
import type { AlertingV2PublicSetup, AlertingV2PublicStart } from '@kbn/alerting-v2-plugin/public';
import type { ApmSharedPluginStart } from '@kbn/apm-shared/public';
import type { CoreStart } from '@kbn/core/public';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { LensPublicStart } from '@kbn/lens-plugin/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import type {
  ObservabilitySharedPluginSetup,
  ObservabilitySharedPluginStart,
} from '@kbn/observability-shared-plugin/public';
import type { CPSPluginStart } from '@kbn/cps/public';
import type { SharePluginSetup, SharePluginStart } from '@kbn/share-plugin/public';
import type { SLOPublicStart } from '@kbn/slo-plugin/public';
import type { TriggersAndActionsUIPublicPluginStart } from '@kbn/triggers-actions-ui-plugin/public';
import type { UnifiedSearchPublicPluginStart } from '@kbn/unified-search-plugin/public';
import type { UxPluginStart } from '@kbn/ux-plugin/public';
import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';
import type { WorkflowsPublicPluginStart } from '@kbn/workflows-management-plugin/public';

export interface DigitalExperienceSetupDeps {
  /** Optional: shows our link-back and sample sessions in the details of our rules' alerts. */
  alertingVTwo?: AlertingV2PublicSetup;
  observabilityShared: ObservabilitySharedPluginSetup;
  share: SharePluginSetup;
  /** Optional: validates scheduled report recipients against the email domain allowlist. */
  actions?: ActionsPublicPluginSetup;
  /** Optional: the scorecard step is only registered where Workflows is. */
  workflowsExtensions?: WorkflowsExtensionsPublicPluginSetup;
}

export interface DigitalExperienceStartDeps {
  apmShared?: ApmSharedPluginStart;
  data: DataPublicPluginStart;
  observabilityShared: ObservabilitySharedPluginStart;
  share: SharePluginStart;
  unifiedSearch: UnifiedSearchPublicPluginStart;
  /** Undefined on serverless, which disables the ux plugin and so has no Classic RUM data. */
  ux?: UxPluginStart;
  /**
   * The frustration dashboard needs both of these, and the Overview's vitals trend needs Lens;
   * without them the page shows a prompt and the Overview leaves the trend out.
   */
  dashboard?: DashboardStart;
  lens?: LensPublicStart;
  /** Optional: present on serverless, where cross-project search can be on. */
  cps?: CPSPluginStart;
  /** Optional: checks Workflows license availability without listing connectors on page load. */
  licensing?: LicensingPluginStart;
  /** Optional: present when Workflows is enabled in Kibana. */
  workflowsManagement?: WorkflowsPublicPluginStart;
  /** Optional: lets a scheduled report create the connector it delivers through without leaving the flyout. */
  triggersActionsUi?: TriggersAndActionsUIPublicPluginStart;
  /** Optional: links alerts to their rules and hands rules off to the full Universal Alerting form. */
  alertingVTwo?: AlertingV2PublicStart;
  /** Optional: writes the SLOs of the templates and shows them, with their details. */
  slo?: SLOPublicStart;
}

export type DigitalExperienceServices = CoreStart &
  DigitalExperienceStartDeps & {
    validateEmailAddresses?: ActionsPublicPluginSetup['validateEmailAddresses'];
  };
