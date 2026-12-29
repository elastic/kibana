/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import type {
  NightshiftInvestigationsServerSetup,
  NightshiftInvestigationsServerStart,
} from '@kbn/nightshift-investigations-plugin/server';
import type { AlertingServerSetup, AlertingServerStart } from '@kbn/alerting-plugin/server';
import type { AlertingServerStart as AlertingV2ServerStart } from '@kbn/alerting-v2-plugin/server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import type { SpaceId } from '@kbn/core-spaces-common';
import type { AgentBuilderPluginSetup, AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type {
  AgentBuilderSmlPluginSetup,
  AgentBuilderSmlPluginStart,
} from '@kbn/agent-builder-sml-plugin/server';
import type {
  EncryptedSavedObjectsPluginSetup,
  EncryptedSavedObjectsPluginStart,
} from '@kbn/encrypted-saved-objects-plugin/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type {
  ElasticAppsPluginSetup,
  ElasticAppsPluginStart,
} from '@kbn/elastic-apps-plugin/server';
import type { CPSServerSetup, CPSServerStart } from '@kbn/cps/server';
import type {
  FieldsMetadataServerSetup,
  FieldsMetadataServerStart,
} from '@kbn/fields-metadata-plugin/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type {
  WorkflowsExtensionsServerPluginSetup,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';
import type {
  NightshiftSourcesServerSetup,
  NightshiftSourcesServerStart,
} from '@kbn/nightshift-sources-plugin/server';
import type { KnowledgeIndicatorReader } from './lib/knowledge_indicators/contract/knowledge_indicator_reader';
import type { TopologySnapshotReader } from './lib/knowledge_indicators/contract/topology_snapshot_reader';
import type { SeveritySync } from './lib/significant_events/events/severity';
import type { DiscoveryHandover } from './lib/maintenance/discovery_handover_types';

/** What other plugins get at start. Read-only knowledge indicator access. */
export interface SignificantEventsServerStart {
  /**
   * Reads the knowledge indicators of one space as the internal user. It takes a space, not a
   * request, because no user's privileges are checked: the caller decides which sources it may
   * read. Brand the space with `asSpaceId` so an empty or wildcard id never reads as a space with
   * no knowledge indicators. To hear about changes, subscribe a workflow to the
   * `significant-events.knowledgeIndicatorsChanged` trigger.
   */
  getKnowledgeIndicatorReader: (params: { spaceId: SpaceId }) => KnowledgeIndicatorReader;
  /**
   * The service topology of one space: its entity and dependency features as nodes and edges, built
   * as `GET /internal/.../topology` builds it. Read as the internal user, like
   * {@link SignificantEventsServerStart.getKnowledgeIndicatorReader}, so the same caller rules apply.
   */
  getTopologySnapshotReader: (params: { spaceId: SpaceId }) => TopologySnapshotReader;
  /**
   * `xpack.significantEvents.discovery.enabled`. While it is `true` Discovery keeps every space, so
   * the detection engine must not call `retireDiscovery` or `purgeDiscovery`. Temporary, like them.
   */
  isDiscoveryEnabled: boolean;
  /**
   * Retires Discovery in a space once the detection engine watches it: turns off the space's
   * scheduled detection and review workflows, its scheduled discovery toggle and the rules behind
   * its knowledge indicator queries, as the system, so no user's privileges are checked: the caller
   * decides whether the space may be handed over. Brand the space with `asSpaceId`. Knowledge
   * indicator generation, onboarding and sync keep running. Does nothing in a retired or purged
   * space. A partial failure doesn't throw: the space comes back `retiring` with `failures`, a
   * second call retries it, and every managed workflow install turns Discovery off there again.
   *
   * Temporary: removed with the legacy Discovery code once every space runs on the engine.
   */
  retireDiscovery: (params: { spaceId: SpaceId }) => Promise<DiscoveryHandover>;
  /**
   * Deletes what `retireDiscovery` turned off in a space: the per-space workflows, and the rules
   * as the caller of `request`, who needs the privilege to delete alerting v2 rules there. Rejects
   * with `DiscoveryNotRetiredError` unless the space is retired, and does nothing in a purged one.
   * Any other failure, a missing privilege included, doesn't throw: the space stays `retired`
   * with `failures` and what is left, and purging again retries it. Temporary, like
   * `retireDiscovery`.
   */
  purgeDiscovery: (params: {
    request: KibanaRequest;
    spaceId: SpaceId;
  }) => Promise<DiscoveryHandover>;
}

export interface SignificantEventsPluginSetupDependencies {
  agentBuilder?: AgentBuilderPluginSetup;
  agentBuilderSml?: AgentBuilderSmlPluginSetup;
  encryptedSavedObjects: EncryptedSavedObjectsPluginSetup;
  alerting: AlertingServerSetup;
  /**
   * `void` is Alerting v2's actual setup contract (`alerting_v2/server/types.ts` declares
   * `export type AlertingServerSetup = void`), not a placeholder. It is spelled out here rather
   * than imported because the alerting_v2 server barrel does not re-export the alias. Depending on
   * it at setup only asserts plugin presence; the usable contract arrives at start.
   */
  alertingVTwo: void;
  fieldsMetadata: FieldsMetadataServerSetup;
  cloud?: CloudSetup;
  cps?: CPSServerSetup;
  workflowsExtensions?: WorkflowsExtensionsServerPluginSetup;
  workflowsManagement?: WorkflowsServerPluginSetup;
  nightshiftSources: NightshiftSourcesServerSetup;
  nightshiftInvestigations?: NightshiftInvestigationsServerSetup;
  elasticApps: ElasticAppsPluginSetup;
}

export interface SignificantEventsPluginStartDependencies {
  actions: ActionsPluginStart;
  security: SecurityPluginStart;
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
  licensing: LicensingPluginStart;
  alerting: AlertingServerStart;
  alertingVTwo: AlertingV2ServerStart;
  inference: InferenceServerStart;
  fieldsMetadata: FieldsMetadataServerStart;
  agentBuilder?: AgentBuilderPluginStart;
  agentBuilderSml?: AgentBuilderSmlPluginStart;
  spaces?: SpacesPluginStart;
  workflowsExtensions?: WorkflowsExtensionsServerPluginStart;
  nightshiftSources: NightshiftSourcesServerStart;
  nightshiftInvestigations?: NightshiftInvestigationsServerStart;
  agenticInvestigations?: AgenticInvestigationsPluginStart;
  cps?: CPSServerStart;
  elasticApps: ElasticAppsPluginStart;
}

export interface SignificantEventsServer {
  core: CoreStart;
  logger: Logger;
  /** `xpack.significantEvents.discovery.enabled`: whether scheduled discovery may be turned on. */
  isDiscoveryEnabled: boolean;
  security: SecurityPluginStart;
  actions: ActionsPluginStart;
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
  inference: InferenceServerStart;
  licensing: LicensingPluginStart;
  isServerless: boolean;
  workflowsExtensions?: WorkflowsExtensionsServerPluginStart;
  workflowsManagement?: WorkflowsServerPluginSetup;
  agentBuilder?: AgentBuilderPluginStart;
  spaces?: SpacesPluginStart;
  cloud?: CloudSetup;
  nightshiftInvestigations?: NightshiftInvestigationsServerStart;
  /** Reads investigations (status of the ones a significant event lists). */
  agenticInvestigations?: AgenticInvestigationsPluginStart;
  /** Keeps an event's stored severity in step with its investigation. */
  severitySync: SeveritySync;
}
