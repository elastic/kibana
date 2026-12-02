/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable } from 'rxjs';
import type { AgenticInvestigationsPublicPluginStart } from '@kbn/agentic-investigations-plugin/public';
import type { ProposalsPublicPluginStart } from '@kbn/proposals-plugin/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import type { CloudStart } from '@kbn/cloud-plugin/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { SecurityPluginStart } from '@kbn/security-plugin/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';
import type { WorkflowsPublicPluginStart } from '@kbn/workflows-management-plugin/public';

export interface AlertZeroClientConfig {
  enabled: boolean;
}

export interface AlertZeroSetupDependencies {
  /** Required plugin, see `requiredPlugins` in kibana.jsonc. */
  workflowsExtensions: WorkflowsExtensionsPublicPluginSetup;
}

export interface AlertZeroStartDependencies {
  licensing: LicensingPluginStart;
  cloud?: CloudStart;
  agentBuilder?: AgentBuilderPluginStart;
  agenticInvestigations?: AgenticInvestigationsPublicPluginStart;
  proposals?: ProposalsPublicPluginStart;
  /** Optional; absent in minimal Kibana deployments without X-Pack security. */
  security?: SecurityPluginStart;
  spaces?: SpacesPluginStart;
  share?: SharePluginStart;
  workflowsManagement?: WorkflowsPublicPluginStart;
}

/**
 * Soft-enable contract. Always returned from `setup()` so optional consumers
 * can gate on `enabled` without reading `xpack.alertzero` config themselves.
 */
export interface AlertZeroPublicSetup {
  enabled: boolean;
}
export interface AlertZeroPublicStart {
  /**
   * Whether the trail can be opened right now, for consumers that hide their entry points while it
   * cannot: true only while `xpack.alertzero.enabled` is on, the per-space AlertZero setting is on, the
   * space is supported, the subscription allows AlertZero and the user may read it. The same conditions
   * decide whether AlertZero shows in the navigation. Emits false until they are known (and always while
   * AlertZero is disabled).
   */
  trailAvailable$: Observable<boolean>;
  setServerlessTierAvailable: (available: boolean) => void;
  /**
   * Opens the trail of an alert in a flyout on top of the current app, with the alert pinned and the
   * Summary tab selected; a second call replaces the open flyout. The flyout code loads on the first
   * call, and `close()` works before it has. Does nothing while AlertZero is disabled; it does not check `trailAvailable$`, so callers gate on it.
   */
  openTrailFlyout: (options: { alertId: string }) => { close: () => void };
}
