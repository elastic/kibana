/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/test';
import type { ToolingLog } from '@kbn/tooling-log';
import { AGENT_POLICY_API_ROUTES, PACKAGE_POLICY_API_ROUTES } from '@kbn/fleet-plugin/common';
import { indexFleetEndpointPolicy } from './index_fleet_endpoint_policy';

const AGENT_POLICY_ID = 'agent-policy-1';

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

interface RequestOptions {
  path: string;
  method: string;
  body?: Record<string, unknown>;
}

const createKbnClient = ({
  createPackagePolicy,
  listPackagePolicies = async () => ({ data: { items: [] } }),
  deleteAgentPolicy = async () => ({ data: { id: AGENT_POLICY_ID } }),
}: {
  createPackagePolicy: () => Promise<unknown>;
  listPackagePolicies?: () => Promise<unknown>;
  deleteAgentPolicy?: () => Promise<unknown>;
}) => {
  const request = jest.fn(async ({ path, method }: RequestOptions) => {
    if (path === AGENT_POLICY_API_ROUTES.CREATE_PATTERN) {
      return { data: { item: { id: AGENT_POLICY_ID } } };
    }
    if (path === AGENT_POLICY_API_ROUTES.DELETE_PATTERN) {
      return deleteAgentPolicy();
    }
    // Fleet's create and list routes share a path: tell them apart by method.
    if (path === PACKAGE_POLICY_API_ROUTES.CREATE_PATTERN && method === 'POST') {
      return createPackagePolicy();
    }
    if (path === PACKAGE_POLICY_API_ROUTES.LIST_PATTERN && method === 'GET') {
      return listPackagePolicies();
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });

  return { kbnClient: { request } as unknown as KbnClient, request };
};

const createLog = () =>
  ({
    debug: jest.fn(),
    verbose: jest.fn(),
    warning: jest.fn(),
    error: jest.fn(),
    indent: jest.fn(),
  }) as unknown as ToolingLog & { warning: jest.Mock };

const requestsTo = (request: jest.Mock, path: string): RequestOptions[] =>
  request.mock.calls.map(([options]) => options).filter((options) => options.path === path);

const index = (kbnClient: KbnClient, log: ToolingLog) =>
  indexFleetEndpointPolicy(kbnClient, 'my policy', '9.0.0', undefined, log);

describe('indexFleetEndpointPolicy', () => {
  it('returns the agent policy and integration policy, and deletes nothing, when both creates succeed', async () => {
    const { kbnClient, request } = createKbnClient({
      createPackagePolicy: async () => ({ data: { item: { id: 'package-policy-1' } } }),
    });

    const response = await index(kbnClient, createLog());

    expect(response.agentPolicies).toEqual([{ id: AGENT_POLICY_ID }]);
    expect(response.integrationPolicies).toEqual([{ id: 'package-policy-1' }]);
    expect(requestsTo(request, AGENT_POLICY_API_ROUTES.DELETE_PATTERN)).toHaveLength(0);
  });

  it('deletes the agent policy it created when the integration policy create fails', async () => {
    const { kbnClient, request } = createKbnClient({
      createPackagePolicy: async () => {
        throw httpError(400, 'Bad Request');
      },
    });

    await expect(index(kbnClient, createLog())).rejects.toThrow('Bad Request');

    expect(requestsTo(request, AGENT_POLICY_API_ROUTES.DELETE_PATTERN)).toEqual([
      expect.objectContaining({ body: { agentPolicyId: AGENT_POLICY_ID, force: true } }),
    ]);
    expect(requestsTo(request, PACKAGE_POLICY_API_ROUTES.DELETE_PATTERN)).toHaveLength(0);
  });

  it('deletes the agent policy when a 409 is for an integration policy on another agent policy', async () => {
    const { kbnClient, request } = createKbnClient({
      createPackagePolicy: async () => {
        throw httpError(409, 'Conflict');
      },
      listPackagePolicies: async () => ({
        data: { items: [{ id: 'someone-else', policy_ids: ['other-agent-policy'] }] },
      }),
    });

    await expect(index(kbnClient, createLog())).rejects.toThrow('Conflict');

    expect(
      requestsTo(request, PACKAGE_POLICY_API_ROUTES.LIST_PATTERN).filter(
        ({ method }) => method === 'GET'
      )
    ).toHaveLength(1);
    expect(requestsTo(request, AGENT_POLICY_API_ROUTES.DELETE_PATTERN)).toHaveLength(1);
  });

  it('reuses the integration policy a lost response already committed, and deletes nothing', async () => {
    const { kbnClient, request } = createKbnClient({
      createPackagePolicy: async () => {
        throw httpError(409, 'Conflict');
      },
      listPackagePolicies: async () => ({
        data: { items: [{ id: 'package-policy-1', policy_ids: [AGENT_POLICY_ID] }] },
      }),
    });

    const response = await index(kbnClient, createLog());

    expect(response.integrationPolicies).toEqual([
      { id: 'package-policy-1', policy_ids: [AGENT_POLICY_ID] },
    ]);
    expect(requestsTo(request, AGENT_POLICY_API_ROUTES.DELETE_PATTERN)).toHaveLength(0);
  });

  it('rethrows the create error, not the delete error, when deleting the agent policy fails too', async () => {
    const { kbnClient } = createKbnClient({
      createPackagePolicy: async () => {
        throw httpError(400, 'Bad Request');
      },
      deleteAgentPolicy: async () => {
        throw httpError(500, 'Delete failed');
      },
    });
    const log = createLog();

    await expect(index(kbnClient, log)).rejects.toThrow('Bad Request');

    expect(log.warning).toHaveBeenCalledWith(
      expect.stringContaining(`Failed to delete agent policy [${AGENT_POLICY_ID}]`)
    );
  });
});
