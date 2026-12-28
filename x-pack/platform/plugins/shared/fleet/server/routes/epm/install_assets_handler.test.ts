/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-internal/mocks';

import type { FleetRequestHandlerContext } from '../..';
import { appContextService } from '../../services';
import { installKibanaAssetsAndReferences } from '../../services/epm/kibana/assets/install';
import {
  getInstallationObject,
  getInstalledPackageWithAssets,
} from '../../services/epm/packages/get';

import { installPackageKibanaAssetsHandler } from './install_assets_handler';

jest.mock('../../services');
jest.mock('../../services/epm/kibana/assets/install');
jest.mock('../../services/epm/packages/get');
jest.mock('../../services/epm/archive/archive_iterator');
jest.mock('../../services/epm/packages/install_state_machine/steps/step_create_alerting_assets');

const mockedAppContextService = jest.mocked(appContextService);
const mockedInstall = jest.mocked(installKibanaAssetsAndReferences);
const mockedAtSpaces = jest.fn();

describe('installPackageKibanaAssetsHandler', () => {
  const callHandler = async (spaceIds?: string[]) => {
    const context = {
      fleet: Promise.resolve({
        internalSoClient: {},
        spaceId: 'default',
        getAllSpaces: jest
          .fn()
          .mockResolvedValue([{ id: 'default' }, { id: 'space-a' }, { id: 'space-b' }]),
      }),
    } as unknown as FleetRequestHandlerContext;
    const request = httpServerMock.createKibanaRequest({
      params: { pkgName: 'system', pkgVersion: '1.0.0' },
      body: spaceIds ? { space_ids: spaceIds } : undefined,
    });
    const response = httpServerMock.createResponseFactory();
    await installPackageKibanaAssetsHandler(context, request as any, response);
    return response;
  };

  const installedSpaces = () => mockedInstall.mock.calls.map(([args]) => args.spaceId);

  beforeEach(() => {
    jest.clearAllMocks();
    mockedAtSpaces.mockResolvedValue({ hasAllRequested: true });
    mockedAppContextService.getSecurity.mockReturnValue({
      authz: {
        actions: { api: { get: jest.fn() } },
        checkPrivilegesWithRequest: () => ({
          atSpaces: mockedAtSpaces,
        }),
      },
    } as any);
    mockedAppContextService.getInternalUserSOClientForSpaceId.mockReturnValue({} as any);
    jest.mocked(getInstalledPackageWithAssets).mockResolvedValue({
      installation: { version: '1.0.0' },
      packageInfo: { title: 'System' },
      paths: [],
      assetsMap: new Map(),
    } as any);
    jest.mocked(getInstallationObject).mockResolvedValue({
      attributes: {
        installed_kibana_space_id: 'default',
        additional_spaces_installed_kibana: { 'space-a': [] },
      },
    } as any);
  });

  it('installs in the current space when no space_ids are given', async () => {
    const response = await callHandler();
    expect(installedSpaces()).toEqual(['default']);
    expect(response.ok).toHaveBeenCalled();
  });

  it('expands "*" to the spaces that do not have the assets yet', async () => {
    const response = await callHandler(['*']);
    expect(installedSpaces()).toEqual(['space-b']);
    expect(mockedAtSpaces).toHaveBeenCalledWith(['*'], expect.anything());
    expect(response.ok).toHaveBeenCalledWith({
      body: { success: true, installed_space_ids: ['space-b'] },
    });
  });

  it('installs nothing for "*" when every space already has the assets', async () => {
    jest.mocked(getInstallationObject).mockResolvedValue({
      attributes: {
        installed_kibana_space_id: 'default',
        additional_spaces_installed_kibana: { 'space-a': [], 'space-b': [] },
      },
    } as any);
    const response = await callHandler(['*']);
    expect(mockedInstall).not.toHaveBeenCalled();
    expect(response.ok).toHaveBeenCalledWith({
      body: { success: true, installed_space_ids: [] },
    });
  });

  it('does not install when the user lacks all-spaces privileges', async () => {
    mockedAtSpaces.mockResolvedValue({ hasAllRequested: false });
    await expect(callHandler(['*'])).rejects.toThrow('No enough permissions');
    expect(mockedInstall).not.toHaveBeenCalled();
  });

  it('keeps explicit spaces alongside "*" without duplicates', async () => {
    await callHandler(['*', 'space-a', 'space-b']);
    expect(installedSpaces()).toEqual(['space-a', 'space-b']);
  });
});
