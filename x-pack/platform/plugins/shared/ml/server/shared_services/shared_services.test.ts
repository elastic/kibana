/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  savedObjectsClientMock,
  securityServiceMock,
  uiSettingsServiceMock,
} from '@kbn/core/server/mocks';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { cloudMock } from '@kbn/cloud-plugin/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import type { PluginStart as DataViewsPluginStart } from '@kbn/data-views-plugin/server';
import type { MlFeatures } from '../../common/constants/app';
import type { MlLicense } from '../../common/license';
import { createSharedServices } from './shared_services';
import { ML_INTERNAL_USER_REQUEST } from './internal_user_request';

const mlLicense = {
  isSecurityEnabled: () => true,
  isMlEnabled: () => true,
  isMinimumLicense: () => true,
  isFullLicense: () => true,
} as MlLicense;

const enabledFeatures: MlFeatures = { ad: true, dfa: true, nlp: true };

describe('createSharedServices', () => {
  // Same shape as the requests Task Manager builds for user-scoped tasks (e.g. workflows)
  const fakeRequest = kibanaRequestFactory({
    headers: { authorization: 'ApiKey dGVzdDp0ZXN0' },
    path: '/',
  });

  const setup = ({ hasAllRequested }: { hasAllRequested: boolean }) => {
    const clusterClient = elasticsearchServiceMock.createClusterClient();
    const scopedClient = elasticsearchServiceMock.createScopedClusterClient();
    const uiSettings = uiSettingsServiceMock.createStartContract();
    clusterClient.asScoped.mockReturnValue(scopedClient);
    const authorization = securityMock.createSetup().authz;
    const checkPrivileges = jest.fn().mockResolvedValue({ hasAllRequested });
    authorization.checkPrivilegesDynamicallyWithRequest.mockReturnValue(checkPrivileges);
    const resolveMlCapabilities = jest.fn();

    const { sharedServicesProviders } = createSharedServices(
      mlLicense,
      undefined,
      cloudMock.createSetup(),
      authorization,
      resolveMlCapabilities,
      () => clusterClient,
      () => savedObjectsClientMock.create(),
      () => uiSettings,
      () => null,
      () => ({}) as DataViewsPluginStart,
      () => securityServiceMock.createStart().audit,
      () => Promise.resolve(),
      null,
      enabledFeatures,
      { isServerless: false, cpsEnabled: false }
    );

    const mlSystem = sharedServicesProviders.mlSystemProvider(
      fakeRequest,
      savedObjectsClientMock.create()
    );

    return {
      mlSystem,
      authorization,
      checkPrivileges,
      resolveMlCapabilities,
      scopedClient,
      clusterClient,
      sharedServicesProviders,
      uiSettings,
    };
  };

  it('authorizes fake requests against the request credentials instead of UI capabilities', async () => {
    const { mlSystem, authorization, checkPrivileges, resolveMlCapabilities, scopedClient } = setup(
      { hasAllRequested: true }
    );

    await mlSystem.mlAnomalySearch({ query: { match_all: {} } }, []);

    expect(authorization.checkPrivilegesDynamicallyWithRequest).toHaveBeenCalledWith(fakeRequest);
    expect(checkPrivileges).toHaveBeenCalledWith({
      kibana: [authorization.actions.ui.get('ml', 'canGetJobs')],
    });
    expect(resolveMlCapabilities).not.toHaveBeenCalled();
    expect(scopedClient.asInternalUser.search).toHaveBeenCalledTimes(1);
  });

  it('rejects fake requests when the request credentials lack the ML privileges', async () => {
    const { mlSystem, scopedClient } = setup({ hasAllRequested: false });

    await expect(mlSystem.mlAnomalySearch({ query: { match_all: {} } }, [])).rejects.toThrow(
      'Insufficient privileges to access feature'
    );
    expect(scopedClient.asInternalUser.search).not.toHaveBeenCalled();
  });

  it('runs ML_INTERNAL_USER_REQUEST as the internal user without a privilege check', async () => {
    const { authorization, resolveMlCapabilities, clusterClient, sharedServicesProviders } = setup({
      hasAllRequested: true,
    });
    clusterClient.asScoped.mockClear();
    const mlSystem = sharedServicesProviders.mlSystemProvider(
      ML_INTERNAL_USER_REQUEST,
      savedObjectsClientMock.create()
    );

    await mlSystem.mlAnomalySearch({ query: { match_all: {} } }, []);

    expect(authorization.checkPrivilegesDynamicallyWithRequest).not.toHaveBeenCalled();
    expect(resolveMlCapabilities).not.toHaveBeenCalled();
    expect(clusterClient.asScoped).not.toHaveBeenCalled();
    expect(clusterClient.asInternalUser.search).toHaveBeenCalledTimes(1);
  });

  it('resolves ELSER as the internal user and scopes UI settings to the given client', async () => {
    const {
      authorization,
      resolveMlCapabilities,
      clusterClient,
      sharedServicesProviders,
      uiSettings,
    } = setup({ hasAllRequested: false });
    clusterClient.asScoped.mockClear();
    clusterClient.asInternalUser.transport.request.mockResolvedValue({ nodes: {} });
    const savedObjectsClient = savedObjectsClientMock.create();

    const model = await sharedServicesProviders.getElserModel(savedObjectsClient);

    expect(model.model_id).toEqual(expect.any(String));
    expect(authorization.checkPrivilegesDynamicallyWithRequest).not.toHaveBeenCalled();
    expect(resolveMlCapabilities).not.toHaveBeenCalled();
    expect(clusterClient.asScoped).not.toHaveBeenCalled();
    expect(uiSettings.asScopedToClient).toHaveBeenCalledWith(savedObjectsClient);
    expect(clusterClient.asInternalUser.transport.request).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/_nodes/ml:true/os' })
    );
  });
});
