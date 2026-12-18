/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { DeleteByQueryResponse } from '@elastic/elasticsearch/lib/api/types';
import seedrandom from 'seedrandom';
import type { KbnClient } from '@kbn/test';
import type { CreatePackagePolicyResponse } from '@kbn/fleet-plugin/common';
import type { ToolingLog } from '@kbn/tooling-log';
import { usageTracker } from './data_loaders/usage_tracker';
import type { TreeOptions } from './generate_data';
import { EndpointDocGenerator } from './generate_data';
import type {
  DeleteIndexedEndpointHostsResponse,
  IndexedHostsResponse,
} from './data_loaders/index_endpoint_hosts';
import {
  deleteIndexedEndpointHosts,
  indexEndpointHostDocs,
} from './data_loaders/index_endpoint_hosts';
import { enableFleetServerIfNecessary } from './data_loaders/index_fleet_server';
import type { IndexedFleetAgentResponse } from './data_loaders/index_fleet_agent';
import { deleteIndexedFleetAgents } from './data_loaders/index_fleet_agent';
import { indexAlerts } from './data_loaders/index_alerts';
import { indexDeviceEvents } from './data_loaders/index_device_events';
import { setupFleetForEndpoint } from './data_loaders/setup_fleet_for_endpoint';
import { createToolingLogger, mergeAndAppendArrays } from './data_loaders/utils';
import {
  waitForMetadataTransformsReady,
  stopMetadataTransforms,
  startMetadataTransforms,
} from './utils/transforms';
import { getEndpointPackageInfo } from './utils/package';

export interface IndexedHostsAndAlertsResponse extends IndexedHostsResponse {
  /**
   * The fake Fleet Server agent this seed indexed into `.fleet-agents`, set only when the active
   * space had none. It is kept apart from `agents` (the endpoint agents) so callers and the
   * metadata waits never see it. `deleteIndexedHostsAndAlerts` deletes it.
   */
  fleetServerAgent?: IndexedFleetAgentResponse;
}

/** Whether a failed seed indexed anything it has to roll back. */
const hasIndexedData = ({
  hosts,
  agents,
  fleetServerAgent,
}: IndexedHostsAndAlertsResponse): boolean =>
  hosts.length > 0 || agents.length > 0 || fleetServerAgent !== undefined;

/**
 * Indexes Endpoint Hosts (with optional Fleet counterparts) along with alerts
 *
 * @param client
 * @param kbnClient
 * @param seed
 * @param numHosts
 * @param numDocs
 * @param metadataIndex
 * @param policyResponseIndex
 * @param eventIndex
 * @param alertIndex
 * @param alertsPerHost
 * @param fleet
 * @param options
 * @param DocGenerator
 * @param withResponseActions
 * @param numResponseActions
 * @param alertIds
 * @param logger_
 * @param waitUntilTransformed
 */
export const indexHostsAndAlerts = usageTracker.track(
  'indexHostsAndAlerts',
  async (
    client: Client,
    kbnClient: KbnClient,
    seed: string,
    numHosts: number,
    numDocs: number,
    metadataIndex: string,
    policyResponseIndex: string,
    eventIndex: string,
    alertIndex: string,
    deviceIndex: string,
    alertsPerHost: number,
    fleet: boolean,
    options: TreeOptions = {},
    DocGenerator: typeof EndpointDocGenerator = EndpointDocGenerator,
    withResponseActions = true,
    numResponseActions?: number,
    alertIds?: string[],
    isServerless: boolean = false,
    logger_?: ToolingLog,
    responseState?: 'success',
    waitUntilTransformed: boolean = true
  ): Promise<IndexedHostsAndAlertsResponse> => {
    const random = seedrandom(seed);
    const logger = logger_ ?? createToolingLogger();
    const epmEndpointPackage = await getEndpointPackageInfo(kbnClient);
    const response: IndexedHostsAndAlertsResponse = {
      hosts: [],
      policyResponses: [],
      agents: [],
      fleetAgentsIndex: '',
      metadataIndex,
      policyResponseIndex,
      actionResponses: [],
      responsesIndex: '',
      actions: [],
      actionsIndex: '',
      endpointActions: [],
      endpointActionsIndex: '',
      endpointActionResponses: [],
      endpointActionResponsesIndex: '',
      integrationPolicies: [],
      agentPolicies: [],
    };
    let metadataTransformsStopped = false;
    // Callers opting out of transformed metadata never read it, so leave the transforms running.
    const shouldWaitForEndpointMetadataDocs = fleet && waitUntilTransformed;

    try {
      // Stop any running metadata transforms before (re)installing/upgrading the Endpoint package.
      // An upgrade deletes and recreates the transform configs, which kills a still-running
      // prior-version transform mid-reload and leaves it in an unrecoverable failed state — that
      // dead transform then never populates the united metadata index and the test's wait times out.
      // The transform id pattern does not depend on the package version, so this also matches the
      // prior version's transforms. On a first install there are none (allow_no_match makes this
      // a no-op).
      if (shouldWaitForEndpointMetadataDocs) {
        // Set before stopping: a force stop can partially succeed before it throws.
        metadataTransformsStopped = true;
        await stopMetadataTransforms(client, epmEndpointPackage.version);
      }

      // Ensure fleet is setup and endpoint package installed
      await setupFleetForEndpoint(kbnClient, logger);

      // If `fleet` integration is true, then ensure a (fake) fleet-server is connected
      if (fleet) {
        const fleetServerAgent = await enableFleetServerIfNecessary(
          client,
          isServerless,
          kbnClient,
          logger
        );

        if (fleetServerAgent) {
          response.fleetServerAgent = fleetServerAgent;
        }
      }

      // Keep a map of host applied policy ids (fake) to real ingest package configs (policy record)
      const realPolicies: Record<string, CreatePackagePolicyResponse['item']> = {};

      if (shouldWaitForEndpointMetadataDocs) {
        await waitForMetadataTransformsReady(client, epmEndpointPackage.version);
        await stopMetadataTransforms(client, epmEndpointPackage.version);
      }

      for (let i = 0; i < numHosts; i++) {
        const generator = new DocGenerator(random);
        const indexedHosts = await indexEndpointHostDocs({
          numDocs,
          client,
          kbnClient,
          realPolicies,
          epmEndpointPackage,
          metadataIndex,
          policyResponseIndex,
          enrollFleet: fleet,
          generator,
          withResponseActions,
          numResponseActions,
          alertIds,
          responseState,
        });

        mergeAndAppendArrays(response, indexedHosts);

        if (alertsPerHost > 0) {
          await indexAlerts({
            client,
            eventIndex,
            alertIndex,
            generator,
            numAlerts: alertsPerHost,
            options,
          });
        }

        if (options.deviceEvents && options.deviceEvents > 0) {
          await indexDeviceEvents({
            client,
            deviceIndex,
            generator,
            numDeviceEvents: options.deviceEvents,
            options,
          });
        }
      }

      if (shouldWaitForEndpointMetadataDocs) {
        await startMetadataTransforms(
          client,
          response.agents.map((agent) => agent.agent?.id ?? ''),
          epmEndpointPackage.version
        );
      }

      return response;
    } catch (error) {
      // Hosts and policies are indexed before metadata transforms start. A throw
      // after that point never returns `response`, so roll those documents back
      // here. Callers only receive this value on success.
      if (hasIndexedData(response)) {
        await deleteIndexedHostsAndAlerts(client, kbnClient, response).catch(() => undefined);
      }
      // Restart only after the rollback so the transforms do not re-materialize the
      // deleted docs, and before returning so callers holding the seeding lock do not
      // release it with the transforms stopped.
      if (metadataTransformsStopped) {
        await startMetadataTransforms(client, [], epmEndpointPackage.version).catch(
          () => undefined
        );
      }
      throw error;
    }
  }
);

export interface DeleteIndexedHostsAndAlertsResponse extends DeleteIndexedEndpointHostsResponse {
  fleetServerAgents: DeleteByQueryResponse | undefined;
}

export const deleteIndexedHostsAndAlerts = async (
  esClient: Client,
  kbnClient: KbnClient,
  indexedData: IndexedHostsAndAlertsResponse
): Promise<DeleteIndexedHostsAndAlertsResponse> => {
  const response = await deleteIndexedEndpointHosts(esClient, kbnClient, indexedData);
  // Only the agent this seed indexed: an agent that existed before the seed is never tracked.
  const fleetServerAgents = indexedData.fleetServerAgent
    ? (await deleteIndexedFleetAgents(esClient, indexedData.fleetServerAgent)).agents
    : undefined;

  return {
    ...response,
    fleetServerAgents,
  };
};
