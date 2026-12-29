/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, KibanaRequest, CustomRequestHandlerContext } from '@kbn/core/server';
import type { AgentBuilderPluginSetup, AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type {
  AgenticInvestigationsPluginSetup,
  AgenticInvestigationsPluginStart,
} from '@kbn/agentic-investigations-plugin/server';
import type { ProposalsPluginSetup, ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import type { ContextEnginePluginSetup } from '@kbn/context-engine-plugin/server';
import type { CPSServerSetup } from '@kbn/cps/server';
import type {
  SearchInferenceEndpointsPluginSetup,
  SearchInferenceEndpointsPluginStart,
} from '@kbn/search-inference-endpoints/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { FleetStartContract } from '@kbn/fleet-plugin/server';
import type { MitreAttackServerStart } from '@kbn/mitre-attack-plugin/server';
import type { TelemetryPluginStart } from '@kbn/telemetry-plugin/server';
import type { WorkflowsExtensionsServerPluginSetup } from '@kbn/workflows-extensions/server';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';

import type { LicensingApiRequestHandlerContext } from '@kbn/licensing-plugin/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { SubscriptionAvailability } from '../common/availability';
import type { AlertZeroAiIndexId } from './context_engine/ai_index_registry';

export type AlertZeroRequestHandlerContext = CustomRequestHandlerContext<{
  licensing: LicensingApiRequestHandlerContext;
  alertzero: {
    subscription: SubscriptionAvailability;
    hasRequiredDependencies: boolean;
    isSpaceSupported: boolean;
  };
}>;

/**
 * Installs threat-intel supply managed workflows owned by security_solution
 * (global ingest/enrich plus the per-space attribute workflow) for the given
 * space. Pushed from security_solution's `start()` so AlertZero can call it when
 * Hunt enable finds a required TI document missing, without owning TI YAML or
 * declaring a reverse plugin dependency.
 */
export type ThreatIntelSupplyWorkflowInstaller = (params: { spaceId: string }) => Promise<void>;

/**
 * Turns off the threat-intel supply workflows a space's Hunt turned on: its attribute workflow and,
 * unless `keepShared`, the ingest and enrich workflows every space shares. Pushed from
 * security_solution's `start()` because only the owning plugin can disable a managed workflow.
 */
export type ThreatIntelSupplyWorkflowDisabler = (params: {
  spaceId: string;
  /** True while Hunt is on in any space. */
  keepShared: boolean;
}) => Promise<void>;

/**
 * Soft-enable contract. Always returned from `setup()` so optional consumers
 * (e.g. security_solution threat-intel supply) can gate on `isEnabled` without
 * reading `xpack.alertzero` config themselves.
 */
export interface AlertZeroPluginSetup {
  setServerlessTierAvailable: (available: boolean) => void;
  /**
   * `false` when the `xpack.alertzero.enabled` kill switch is off, in which case AlertZero
   * registered nothing — including its `securitySolution:enableAlertZero` advanced setting.
   * Serverless checks this before allowlisting that setting: allowlisting an unregistered key
   * fails startup in dev (`UiSettingsService#validateAllowlist`).
   */
  isEnabled: boolean;
}
export interface AlertZeroPluginStart {
  /**
   * Lets an optional consumer that already depends on this plugin (e.g. security_solution, via
   * the `isEnabled` soft-flag above) register the TI owner installer from its own `start()`, so
   * Hunt ensure can install missing supply workflows without AlertZero owning those definitions.
   * This is a push, not a pull: this plugin declaring a reverse dependency on that consumer
   * instead would make the two plugins depend on each other, which fails Kibana's plugin boot
   * with a circular-dependency error.
   */
  registerThreatIntelSupplyWorkflowInstaller: (
    installer: ThreatIntelSupplyWorkflowInstaller
  ) => void;
  /** Registered the same way, so turning AlertZero off also turns off the supply workflows. */
  registerThreatIntelSupplyWorkflowDisabler: (disabler: ThreatIntelSupplyWorkflowDisabler) => void;
  /**
   * False while a space-scoped AI index's template install is in flight, and after it fails, so
   * its writer does not auto-create the index from the base template. True for any other index.
   * Read it before each write: the value changes after `start` returns.
   */
  isAiIndexWritable: (aiIndexId: AlertZeroAiIndexId) => boolean;
}

export interface AlertZeroSetupDependencies {
  features: FeaturesPluginSetup;
  taskManager: TaskManagerSetupContract;
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup;
  workflowsManagement: WorkflowsServerPluginSetup;
  agentBuilder?: AgentBuilderPluginSetup;
  agenticInvestigations?: AgenticInvestigationsPluginSetup;
  proposals?: ProposalsPluginSetup;
  searchInferenceEndpoints?: SearchInferenceEndpointsPluginSetup;
  contextEngine?: ContextEnginePluginSetup;
  cps?: CPSServerSetup;
}

export interface AlertZeroStartDependencies {
  taskManager: TaskManagerStartContract;
  security?: SecurityPluginStart;
  spaces?: SpacesPluginStart;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart;
  agentBuilder?: AgentBuilderPluginStart;
  agenticInvestigations?: AgenticInvestigationsPluginStart;
  proposals?: ProposalsPluginStart;
  /**
   * Optional, matching the plugin manifest. Requiring it would take the whole
   * plugin down with it, including the index-scope, Tier 1 and candidates routes
   * that need no model at all. Absence is handled at the Tier 2 boundary
   * instead: `resolveScopedModel` reports `no_inference_plugin`, the coordinator
   * degrades to Tier 1, and the standalone Tier 2 route answers 503.
   */
  inference?: InferenceServerStart;
  /**
   * Optional, matching the plugin manifest. Setup registers the AlertZero model
   * tiers through it; start needs it again so hunt routes can resolve the
   * connector an operator picked for a tier.
   */
  searchInferenceEndpoints?: SearchInferenceEndpointsPluginStart;
  /**
   * Optional, matching the plugin manifest. Resolves a hunted host's Fleet
   * enrollment so package_report can fill a respond action's endpoint_ids.
   * Absence degrades every host to unenrolled, same as no agent found.
   */
  fleet?: FleetStartContract;
  /**
   * Optional, matching the plugin manifest. Supplies the MITRE data client behind the Tier 2
   * technique catalog. Absence (or its managed source being off) leaves the catalog empty.
   */
  mitreAttack?: MitreAttackServerStart;
  /**
   * Optional, matching the plugin manifest. The report step reads its opt-in state before any
   * Elasticsearch work; a missing telemetry plugin counts as opted out.
   */
  telemetry?: TelemetryPluginStart;
}

export type AlertZeroRouter = IRouter<AlertZeroRequestHandlerContext>;
export type AlertZeroSpaceIdResolver = (request: KibanaRequest) => string;
