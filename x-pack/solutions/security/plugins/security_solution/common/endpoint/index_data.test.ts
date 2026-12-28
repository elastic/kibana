/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { KbnClient } from '@kbn/test';
import type { ToolingLog } from '@kbn/tooling-log';
import type { DeleteByQueryResponse } from '@elastic/elasticsearch/lib/api/types';
import type { IndexedHostsAndAlertsResponse } from './index_data';
import { deleteIndexedHostsAndAlerts, indexHostsAndAlerts } from './index_data';
import type { IndexedHostsResponse } from './data_loaders/index_endpoint_hosts';
import {
  deleteIndexedEndpointHosts,
  indexEndpointHostDocs,
} from './data_loaders/index_endpoint_hosts';
import {
  startMetadataTransforms,
  stopMetadataTransforms,
  waitForMetadataTransformsReady,
} from './utils/transforms';
import { getEndpointPackageInfo } from './utils/package';
import { enableFleetServerIfNecessary } from './data_loaders/index_fleet_server';
import type { IndexedFleetAgentResponse } from './data_loaders/index_fleet_agent';
import { deleteIndexedFleetAgents } from './data_loaders/index_fleet_agent';

jest.mock('./data_loaders/index_endpoint_hosts');
jest.mock('./utils/transforms');
jest.mock('./utils/package');
jest.mock('./data_loaders/setup_fleet_for_endpoint');
jest.mock('./data_loaders/index_fleet_server');
jest.mock('./data_loaders/index_fleet_agent');

const packageVersion = '9.0.0';
const fleetServerAgent = {
  agents: [{ local_metadata: { elastic: { agent: { id: 'fleet-server-1' } } } }],
  fleetAgentsIndex: '.fleet-agents',
} as unknown as IndexedFleetAgentResponse;
const client = {} as Client;
const kbnClient = {} as KbnClient;
const logger = {
  info: jest.fn(),
  verbose: jest.fn(),
  debug: jest.fn(),
  warning: jest.fn(),
  error: jest.fn(),
} as unknown as ToolingLog;

const runIndexHostsAndAlerts = (fleet: boolean, waitUntilTransformed?: boolean) =>
  indexHostsAndAlerts(
    client,
    kbnClient,
    'seed',
    1,
    1,
    'metrics-endpoint.metadata-default',
    'metrics-endpoint.policy-default',
    'logs-endpoint.events.process-default',
    'logs-endpoint.alerts-default',
    'logs-endpoint.events.device-default',
    0,
    fleet,
    {},
    undefined,
    true,
    undefined,
    undefined,
    false,
    logger,
    undefined,
    waitUntilTransformed
  );

describe('indexHostsAndAlerts', () => {
  const seedingError = new Error('bulk failed');

  beforeEach(() => {
    jest.mocked(getEndpointPackageInfo).mockResolvedValue({
      version: packageVersion,
    } as Awaited<ReturnType<typeof getEndpointPackageInfo>>);
    jest.mocked(waitForMetadataTransformsReady).mockResolvedValue(undefined);
    jest.mocked(stopMetadataTransforms).mockResolvedValue(undefined);
    jest.mocked(startMetadataTransforms).mockResolvedValue(undefined);
    jest.mocked(indexEndpointHostDocs).mockRejectedValue(seedingError);
    jest.mocked(enableFleetServerIfNecessary).mockResolvedValue(undefined);
    jest.mocked(deleteIndexedFleetAgents).mockResolvedValue({ agents: undefined });
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('restarts the metadata transforms it stopped when host seeding fails', async () => {
    await expect(runIndexHostsAndAlerts(true)).rejects.toBe(seedingError);

    expect(stopMetadataTransforms).toHaveBeenCalledWith(client, packageVersion);
    expect(startMetadataTransforms).toHaveBeenCalledTimes(1);
    expect(startMetadataTransforms).toHaveBeenCalledWith(client, [], packageVersion);
    expect(jest.mocked(stopMetadataTransforms).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(startMetadataTransforms).mock.invocationCallOrder[0]
    );
  });

  it('does not touch the metadata transforms when fleet is disabled', async () => {
    await expect(runIndexHostsAndAlerts(false)).rejects.toBe(seedingError);

    expect(stopMetadataTransforms).not.toHaveBeenCalled();
    expect(startMetadataTransforms).not.toHaveBeenCalled();
  });

  it('rethrows the seeding error when the transform restart also fails', async () => {
    jest.mocked(startMetadataTransforms).mockRejectedValue(new Error('restart failed'));

    await expect(runIndexHostsAndAlerts(true)).rejects.toBe(seedingError);
    expect(startMetadataTransforms).toHaveBeenCalledWith(client, [], packageVersion);
  });

  it('rolls back the seeded hosts before restarting the transforms when the first restart fails', async () => {
    const restartError = new Error('start failed');
    jest.mocked(indexEndpointHostDocs).mockResolvedValue({
      hosts: [{ agent: { id: 'agent-1' } }],
      agents: [{ agent: { id: 'agent-1' } }],
    } as unknown as IndexedHostsResponse);
    jest.mocked(startMetadataTransforms).mockRejectedValueOnce(restartError);

    await expect(runIndexHostsAndAlerts(true)).rejects.toBe(restartError);

    const { calls, invocationCallOrder } = jest.mocked(startMetadataTransforms).mock;
    expect(calls).toEqual([
      [client, ['agent-1'], packageVersion],
      [client, [], packageVersion],
    ]);
    expect(deleteIndexedEndpointHosts).toHaveBeenCalledTimes(1);
    expect(invocationCallOrder[0]).toBeLessThan(
      jest.mocked(deleteIndexedEndpointHosts).mock.invocationCallOrder[0]
    );
    expect(jest.mocked(deleteIndexedEndpointHosts).mock.invocationCallOrder[0]).toBeLessThan(
      invocationCallOrder[1]
    );
  });

  it('deletes the Fleet Server agent it indexed when host seeding fails', async () => {
    jest.mocked(enableFleetServerIfNecessary).mockResolvedValue(fleetServerAgent);

    await expect(runIndexHostsAndAlerts(true)).rejects.toBe(seedingError);

    expect(deleteIndexedFleetAgents).toHaveBeenCalledWith(client, fleetServerAgent);
  });

  it('does not delete a Fleet Server agent it did not index when host seeding fails', async () => {
    await expect(runIndexHostsAndAlerts(true)).rejects.toBe(seedingError);

    expect(deleteIndexedFleetAgents).not.toHaveBeenCalled();
  });

  describe('when host seeding succeeds', () => {
    beforeEach(() => {
      jest.mocked(indexEndpointHostDocs).mockResolvedValue({
        hosts: [],
        agents: [{ agent: { id: 'agent-1' } }],
      } as unknown as IndexedHostsResponse);
    });

    it('leaves the metadata transforms untouched when `waitUntilTransformed` is false', async () => {
      await runIndexHostsAndAlerts(true, false);

      expect(indexEndpointHostDocs).toHaveBeenCalledTimes(1);
      expect(waitForMetadataTransformsReady).not.toHaveBeenCalled();
      expect(stopMetadataTransforms).not.toHaveBeenCalled();
      expect(startMetadataTransforms).not.toHaveBeenCalled();
    });

    it.each([
      ['omitted', undefined],
      ['true', true],
    ])(
      'waits for, stops and restarts the metadata transforms when `waitUntilTransformed` is %s',
      async (_label, waitUntilTransformed) => {
        await runIndexHostsAndAlerts(true, waitUntilTransformed);

        expect(waitForMetadataTransformsReady).toHaveBeenCalledWith(client, packageVersion);
        expect(stopMetadataTransforms).toHaveBeenCalledWith(client, packageVersion);
        expect(startMetadataTransforms).toHaveBeenCalledWith(client, ['agent-1'], packageVersion);
      }
    );

    it('returns the Fleet Server agent it indexed apart from the endpoint agents', async () => {
      jest.mocked(enableFleetServerIfNecessary).mockResolvedValue(fleetServerAgent);

      const response = await runIndexHostsAndAlerts(true);

      expect(response.fleetServerAgent).toBe(fleetServerAgent);
      expect(response.agents).toEqual([{ agent: { id: 'agent-1' } }]);
      expect(startMetadataTransforms).toHaveBeenCalledWith(client, ['agent-1'], packageVersion);
    });

    it('does not return a Fleet Server agent when one already existed', async () => {
      const response = await runIndexHostsAndAlerts(true);

      expect(response).not.toHaveProperty('fleetServerAgent');
    });

    it('does not index a Fleet Server agent without fleet', async () => {
      const response = await runIndexHostsAndAlerts(false);

      expect(enableFleetServerIfNecessary).not.toHaveBeenCalled();
      expect(response).not.toHaveProperty('fleetServerAgent');
    });

    it('does not touch the metadata transforms without fleet, regardless of the flag', async () => {
      await runIndexHostsAndAlerts(false);

      expect(waitForMetadataTransformsReady).not.toHaveBeenCalled();
      expect(stopMetadataTransforms).not.toHaveBeenCalled();
      expect(startMetadataTransforms).not.toHaveBeenCalled();
    });
  });
});

describe('deleteIndexedHostsAndAlerts', () => {
  const indexedData = {
    hosts: [],
    agents: [],
  } as unknown as IndexedHostsAndAlertsResponse;
  const fleetServerDelete = { deleted: 1 } as DeleteByQueryResponse;

  beforeEach(() => {
    jest.mocked(deleteIndexedEndpointHosts).mockResolvedValue({
      hosts: undefined,
      policyResponses: undefined,
      agents: undefined,
      responses: undefined,
      actions: undefined,
      endpointActionRequests: undefined,
      endpointActionResponses: undefined,
      integrationPolicies: undefined,
      agentPolicies: undefined,
    });
    jest.mocked(deleteIndexedFleetAgents).mockResolvedValue({ agents: fleetServerDelete });
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('deletes the Fleet Server agent the seed indexed, after the endpoint hosts', async () => {
    const response = await deleteIndexedHostsAndAlerts(client, kbnClient, {
      ...indexedData,
      fleetServerAgent,
    });

    expect(deleteIndexedFleetAgents).toHaveBeenCalledTimes(1);
    expect(deleteIndexedFleetAgents).toHaveBeenCalledWith(client, fleetServerAgent);
    expect(jest.mocked(deleteIndexedEndpointHosts).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(deleteIndexedFleetAgents).mock.invocationCallOrder[0]
    );
    expect(response.fleetServerAgents).toBe(fleetServerDelete);
  });

  it('leaves Fleet Server agents alone when the seed did not index one', async () => {
    const response = await deleteIndexedHostsAndAlerts(client, kbnClient, indexedData);

    expect(deleteIndexedEndpointHosts).toHaveBeenCalledWith(client, kbnClient, indexedData);
    expect(deleteIndexedFleetAgents).not.toHaveBeenCalled();
    expect(response.fleetServerAgents).toBeUndefined();
  });
});
