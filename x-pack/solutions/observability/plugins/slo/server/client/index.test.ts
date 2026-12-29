/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { SecurityException, SLOResourcesNotInstalled } from '../errors';
import { createSLO, createSLOParams } from '../services/fixtures/slo';
import { createSloClientScopedClientsMock } from './mocks';
import type { SloClient } from '.';
import { createSloClient } from '.';

const mockCreateExecute = jest.fn();
const mockUpdateExecute = jest.fn();
const mockDeleteExecute = jest.fn();
const mockFindDefinitionsExecute = jest.fn();

jest.mock('../services/create_slo', () => ({
  CreateSLO: jest.fn().mockImplementation(() => ({ execute: mockCreateExecute })),
}));
jest.mock('../services/update_slo', () => ({
  UpdateSLO: jest.fn().mockImplementation(() => ({ execute: mockUpdateExecute })),
}));
jest.mock('../services/delete_slo', () => ({
  DeleteSLO: jest.fn().mockImplementation(() => ({ execute: mockDeleteExecute })),
}));
jest.mock('../services/find_slo_definitions', () => ({
  FindSLODefinitions: jest.fn().mockImplementation(() => ({
    execute: mockFindDefinitionsExecute,
  })),
}));

const createParams = createSLOParams();
const emptyFindDefinitionsResponse = { page: 1, perPage: 25, total: 0, results: [] };

describe('SloClient', () => {
  const setup = ({
    licenseType = 'platinum',
    authzResult,
    authorized = true,
  }: {
    licenseType?: 'basic' | 'platinum';
    authzResult?: Record<string, boolean>;
    authorized?: boolean;
  } = {}) => {
    const request = httpServerMock.createKibanaRequest({
      kibanaRequestState: { requestId: '123', requestUuid: '123', startTime: 0, authzResult },
    });
    const licensing = licensingMock.createStart();
    licensing.getLicense.mockResolvedValue(
      licensingMock.createLicense({ license: { type: licenseType } })
    );

    const { authz } = securityMock.createSetup();
    authz.mode.useRbacForRequest.mockReturnValue(true);
    jest.mocked(authz.actions.api.get).mockImplementation((operation) => `api:${operation}`);
    const atSpace = jest.fn().mockResolvedValue({
      hasAllRequested: authorized,
      username: 'user',
      privileges: { kibana: [], elasticsearch: { cluster: [], index: {} } },
    });
    authz.checkPrivilegesWithRequest.mockReturnValue({ atSpace });

    const scopedClients = createSloClientScopedClientsMock();
    const { repository, settingsRepository, getRulesClient } = scopedClients;
    const resourceInstallState = { ensureInstalled: jest.fn().mockResolvedValue(undefined) };

    const client = createSloClient({
      request,
      logger: loggingSystemMock.createLogger(),
      scopedClients,
      resourceInstallState,
      licensing,
      authz,
    });

    return {
      client,
      atSpace,
      getRulesClient,
      repository,
      settingsRepository,
      resourceInstallState,
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('create', () => {
    it('installs the resources and creates the SLO', async () => {
      const { client, atSpace, resourceInstallState } = setup();
      mockCreateExecute.mockResolvedValue({ id: 'slo-id' });

      await expect(client.create(createParams)).resolves.toEqual({ id: 'slo-id' });
      expect(atSpace).toHaveBeenCalledWith('my-space', { kibana: ['api:slo_write'] });
      expect(resourceInstallState.ensureInstalled).toHaveBeenCalled();
      expect(mockCreateExecute).toHaveBeenCalledWith(createParams);
    });

    it('rejects without a platinum license', async () => {
      const { client, resourceInstallState } = setup({ licenseType: 'basic' });

      await expect(client.create(createParams)).rejects.toBeInstanceOf(SecurityException);
      expect(resourceInstallState.ensureInstalled).not.toHaveBeenCalled();
      expect(mockCreateExecute).not.toHaveBeenCalled();
    });

    it('rejects a user without the write privilege', async () => {
      const { client, resourceInstallState } = setup({ authorized: false });

      await expect(client.create(createParams)).rejects.toBeInstanceOf(SecurityException);
      expect(resourceInstallState.ensureInstalled).not.toHaveBeenCalled();
      expect(mockCreateExecute).not.toHaveBeenCalled();
    });

    it('rejects before any mutation when the resources are not installed', async () => {
      const { client, resourceInstallState } = setup();
      resourceInstallState.ensureInstalled.mockRejectedValue(
        new SLOResourcesNotInstalled('not ready')
      );

      await expect(client.create(createParams)).rejects.toBeInstanceOf(SLOResourcesNotInstalled);
      expect(mockCreateExecute).not.toHaveBeenCalled();
    });

    it('skips the privilege check when the route already authorized the privilege', async () => {
      const { client, atSpace } = setup({ authzResult: { slo_write: true }, authorized: false });
      mockCreateExecute.mockResolvedValue({ id: 'slo-id' });

      await expect(client.create(createParams)).resolves.toEqual({ id: 'slo-id' });
      expect(atSpace).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('installs the resources and updates the SLO', async () => {
      const { client, atSpace, resourceInstallState } = setup();
      mockUpdateExecute.mockResolvedValue({ id: 'slo-id', name: 'new name' });

      await expect(client.update('slo-id', { name: 'new name' })).resolves.toEqual({
        id: 'slo-id',
        name: 'new name',
      });
      expect(atSpace).toHaveBeenCalledWith('my-space', { kibana: ['api:slo_write'] });
      expect(resourceInstallState.ensureInstalled).toHaveBeenCalled();
      expect(mockUpdateExecute).toHaveBeenCalledWith('slo-id', { name: 'new name' });
    });

    it('rejects before any mutation when the resources are not installed', async () => {
      const { client, resourceInstallState } = setup();
      resourceInstallState.ensureInstalled.mockRejectedValue(
        new SLOResourcesNotInstalled('not ready')
      );

      await expect(client.update('slo-id', { name: 'new name' })).rejects.toBeInstanceOf(
        SLOResourcesNotInstalled
      );
      expect(mockUpdateExecute).not.toHaveBeenCalled();
    });
  });

  describe('delete', () => {
    it('deletes the SLO without installing the resources', async () => {
      const { client, atSpace, resourceInstallState, getRulesClient } = setup();

      await expect(client.delete('slo-id')).resolves.toBeUndefined();
      expect(atSpace).toHaveBeenCalledWith('my-space', { kibana: ['api:slo_write'] });
      expect(resourceInstallState.ensureInstalled).not.toHaveBeenCalled();
      expect(getRulesClient).toHaveBeenCalledTimes(1);
      expect(mockDeleteExecute).toHaveBeenCalledWith('slo-id');
    });

    it('does not build the rules client without the write privilege', async () => {
      const { client, getRulesClient } = setup({ authorized: false });

      await expect(client.delete('slo-id')).rejects.toBeInstanceOf(SecurityException);
      expect(getRulesClient).not.toHaveBeenCalled();
    });
  });

  describe('findDefinitions', () => {
    it('finds the SLO definitions with the read privilege', async () => {
      const { client, atSpace } = setup();
      mockFindDefinitionsExecute.mockResolvedValue(emptyFindDefinitionsResponse);

      await expect(client.findDefinitions({ search: 'my' })).resolves.toEqual({
        page: 1,
        perPage: 25,
        total: 0,
        results: [],
      });
      expect(atSpace).toHaveBeenCalledWith('my-space', { kibana: ['api:slo_read'] });
      expect(mockFindDefinitionsExecute).toHaveBeenCalledWith({ search: 'my' });
    });

    it('defaults to an empty query', async () => {
      const { client } = setup();
      mockFindDefinitionsExecute.mockResolvedValue(emptyFindDefinitionsResponse);

      await client.findDefinitions();

      expect(mockFindDefinitionsExecute).toHaveBeenCalledWith({});
    });
  });

  describe('getDefinition', () => {
    it('returns the encoded SLO definition', async () => {
      const { client, atSpace, repository } = setup();
      const slo = createSLO({ id: 'my-slo-id' });
      repository.findById.mockResolvedValue(slo);

      const definition = await client.getDefinition('my-slo-id');

      expect(atSpace).toHaveBeenCalledWith('my-space', { kibana: ['api:slo_read'] });
      expect(repository.findById).toHaveBeenCalledWith('my-slo-id');
      expect(definition).toEqual(
        expect.objectContaining({
          id: 'my-slo-id',
          name: slo.name,
          createdAt: slo.createdAt.toISOString(),
        })
      );
    });

    it('rejects a user without the read privilege', async () => {
      const { client, repository } = setup({ authorized: false });

      await expect(client.getDefinition('my-slo-id')).rejects.toBeInstanceOf(SecurityException);
      expect(repository.findById).not.toHaveBeenCalled();
    });
  });

  describe.each([
    ['findSlos', (client: SloClient) => client.findSlos({})],
    ['getGroupedStats', (client: SloClient) => client.getGroupedStats({ type: 'apm' })],
    ['getSummaryIndices', (client: SloClient) => client.getSummaryIndices()],
  ])('%s', (_, read) => {
    it('rejects without a platinum license', async () => {
      const { client, settingsRepository } = setup({ licenseType: 'basic' });

      await expect(read(client)).rejects.toBeInstanceOf(SecurityException);
      expect(settingsRepository.get).not.toHaveBeenCalled();
    });

    it('rejects a user without the read privilege', async () => {
      const { client, atSpace, settingsRepository } = setup({ authorized: false });

      await expect(read(client)).rejects.toBeInstanceOf(SecurityException);
      expect(atSpace).toHaveBeenCalledWith('my-space', { kibana: ['api:slo_read'] });
      expect(settingsRepository.get).not.toHaveBeenCalled();
    });
  });

  it('does not build the rules client for reads and other writes', async () => {
    const { client, getRulesClient, repository } = setup();
    repository.findById.mockResolvedValue(createSLO({ id: 'my-slo-id' }));
    mockFindDefinitionsExecute.mockResolvedValue(emptyFindDefinitionsResponse);
    mockCreateExecute.mockResolvedValue({ id: 'slo-id' });
    mockUpdateExecute.mockResolvedValue({ id: 'slo-id' });

    await client.getDefinition('my-slo-id');
    await client.findDefinitions();
    await client.create(createParams);
    await client.update('slo-id', { name: 'new name' });

    expect(getRulesClient).not.toHaveBeenCalled();
  });
});
