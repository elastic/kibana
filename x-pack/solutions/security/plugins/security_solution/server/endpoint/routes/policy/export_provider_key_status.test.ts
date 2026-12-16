/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import type { HttpApiTestSetupMock } from '../../mocks';
import { createHttpApiTestSetupMock } from '../../mocks';
import type { GetExportProviderKeyStatusRequestParams } from '../../../../common/api/endpoint';
import { EXPORT_PROVIDER_KEY_STATUS_ROUTE } from '../../../../common/endpoint/constants';
import { setExportProviders } from '../../../../common/endpoint/models/export_providers';
import { FleetPackagePolicyGenerator } from '../../../../common/endpoint/data_generators/fleet_package_policy_generator';
import type { ExportProvider, PolicyData } from '../../../../common/endpoint/types';
import { NotFoundError, EndpointAuthorizationError } from '../../errors';
import type {
  ExportProviderKeyClientInterface,
  ExportProviderKeyMetadata,
} from '../../lib/export_provider_keys';
import type { EndpointInternalFleetServicesInterfaceMocked } from '../../services/fleet/endpoint_fleet_services_factory.mocks';
import { registerGetExportProviderKeyStatusRoute } from './export_provider_key_status';

type Params = GetExportProviderKeyStatusRequestParams;
type MockedKeyClient = jest.Mocked<ExportProviderKeyClientInterface>;

const PACKAGE_POLICY_ID = 'package-policy-1';
const OTHER_POLICY_ID = 'other-policy-secret-id';

const packagePolicyGenerator = new FleetPackagePolicyGenerator('export-provider-key-status-tests');

const buildPolicy = (providers: ExportProvider[]): PolicyData => {
  const policy = packagePolicyGenerator.generateEndpointPackagePolicy({ id: PACKAGE_POLICY_ID });

  policy.inputs[0].config.policy.value = setExportProviders(
    policy.inputs[0].config.policy.value,
    providers
  );

  return policy;
};

const buildProvider = (id: string, keyId?: string): ExportProvider => ({
  id,
  type: 'azure_blob',
  account_name: `acct-${id}`,
  container: `dumps-${id}`,
  ...(keyId ? { credentials: { type: 'account_key', key_id: keyId } } : {}),
});

const buildMetadata = (
  provider: ExportProvider,
  keyId: string,
  overrides: Partial<ExportProviderKeyMetadata> = {}
): ExportProviderKeyMetadata => ({
  id: keyId,
  package_policy_id: PACKAGE_POLICY_ID,
  account_name: provider.account_name,
  container: provider.container,
  created_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const NOT_FOUND_MESSAGE = `Elastic Defend policy [${PACKAGE_POLICY_ID}] not found`;

describe('GET export provider key status route', () => {
  let apiTestSetup: HttpApiTestSetupMock<Params>;
  let httpRequestMock: ReturnType<HttpApiTestSetupMock<Params>['createRequestMock']>;
  let httpHandlerContextMock: HttpApiTestSetupMock<Params>['httpHandlerContextMock'];
  let httpResponseMock: HttpApiTestSetupMock<Params>['httpResponseMock'];
  let keyClient: MockedKeyClient;
  let fleetServices: EndpointInternalFleetServicesInterfaceMocked;

  const storedProvider = buildProvider('stored', 'key-stored');
  const missingProvider = buildProvider('missing');
  const otherPolicyProvider = buildProvider('other-policy', 'key-other-policy');
  const notFoundProvider = buildProvider('not-found', 'key-not-found');
  const otherDestinationProvider = buildProvider('other-destination', 'key-other-destination');

  const callRoute = async (): Promise<void> => {
    await apiTestSetup
      .getRegisteredVersionedRoute('get', EXPORT_PROVIDER_KEY_STATUS_ROUTE, '1')
      .routeHandler(httpHandlerContextMock, httpRequestMock, httpResponseMock);
  };

  const expectNotFound = (): void => {
    expect(httpResponseMock.notFound).toHaveBeenCalledWith({
      body: expect.objectContaining({ message: NOT_FOUND_MESSAGE }),
    });
  };

  beforeEach(() => {
    apiTestSetup = createHttpApiTestSetupMock<Params>();
    ({ httpHandlerContextMock, httpResponseMock } = apiTestSetup);

    apiTestSetup.endpointAppContextMock.experimentalFeatures = {
      ...apiTestSetup.endpointAppContextMock.experimentalFeatures,
      responseActionsEndpointFileExport: true,
    };

    httpRequestMock = apiTestSetup.createRequestMock({
      params: { package_policy_id: PACKAGE_POLICY_ID },
    });

    (
      apiTestSetup.endpointAppContextMock.service.getLicenseService().isAtLeast as jest.Mock
    ).mockReturnValue(true);

    keyClient =
      apiTestSetup.endpointAppContextMock.service.getExportProviderKeyClient() as MockedKeyClient;
    keyClient.isEncryptionAvailable.mockReturnValue(true);
    keyClient.getKeyMetadata.mockResolvedValue(
      new Map([['key-stored', buildMetadata(storedProvider, 'key-stored')]])
    );

    fleetServices =
      apiTestSetup.endpointAppContextMock.service.getInternalFleetServices() as EndpointInternalFleetServicesInterfaceMocked;
    fleetServices.ensureInCurrentSpace.mockResolvedValue(undefined);
    fleetServices.packagePolicy.get.mockResolvedValue(buildPolicy([storedProvider]));

    registerGetExportProviderKeyStatusRoute(
      apiTestSetup.routerMock,
      apiTestSetup.endpointAppContextMock
    );
  });

  it('does not register the route when the feature flag is off', () => {
    apiTestSetup.endpointAppContextMock.experimentalFeatures = {
      ...apiTestSetup.endpointAppContextMock.experimentalFeatures,
      responseActionsEndpointFileExport: false,
    };
    apiTestSetup.routerMock.versioned.get.mockClear();

    registerGetExportProviderKeyStatusRoute(
      apiTestSetup.routerMock,
      apiTestSetup.endpointAppContextMock
    );

    expect(apiTestSetup.routerMock.versioned.get).not.toHaveBeenCalled();
  });

  it('responds with forbidden when the user lacks canReadPolicyManagement', async () => {
    apiTestSetup.setEndpointAuthz({ canReadPolicyManagement: false });

    await callRoute();

    expect(httpResponseMock.forbidden).toHaveBeenCalledWith({
      body: expect.any(EndpointAuthorizationError),
    });
    expect(fleetServices.packagePolicy.get).not.toHaveBeenCalled();
  });

  it('responds with 200 when the user can read but not write policy management', async () => {
    apiTestSetup.setEndpointAuthz({
      canReadPolicyManagement: true,
      canWritePolicyManagement: false,
    });

    await callRoute();

    expect(httpResponseMock.ok).toHaveBeenCalledWith({
      body: { items: [{ provider_id: 'stored', status: 'stored' }] },
    });
  });

  it('responds with 403 when the license is below Enterprise', async () => {
    const licenseService = apiTestSetup.endpointAppContextMock.service.getLicenseService();

    (licenseService.isAtLeast as jest.Mock).mockReturnValue(false);
    (licenseService.getLicenseInformation as jest.Mock).mockReturnValue(
      licenseMock.createLicense({ license: { type: 'platinum', mode: 'platinum' } })
    );

    await callRoute();

    expect(httpResponseMock.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: expect.objectContaining({
        message: 'Platinum license does not support this action. Please upgrade your license.',
      }),
    });
    expect(fleetServices.packagePolicy.get).not.toHaveBeenCalled();
  });

  it('responds with 403 when the serverless product feature is disabled', async () => {
    jest
      .spyOn(apiTestSetup.endpointAppContextMock.service.getProductFeaturesService(), 'isEnabled')
      .mockReturnValue(false);

    await callRoute();

    expect(httpResponseMock.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: expect.objectContaining({
        message: 'To configure export providers, you must add Endpoint Complete to your project.',
      }),
    });
  });

  it('responds with 404 when the package policy saved object is not found', async () => {
    fleetServices.packagePolicy.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError(
        'ingest-package-policies',
        PACKAGE_POLICY_ID
      )
    );

    await callRoute();

    expectNotFound();
  });

  it('responds with 404 when the package policy does not exist', async () => {
    fleetServices.packagePolicy.get.mockResolvedValue(null);

    await callRoute();

    expectNotFound();
  });

  it('responds with 404 when the package policy is not an Endpoint policy', async () => {
    fleetServices.packagePolicy.get.mockResolvedValue({
      ...buildPolicy([storedProvider]),
      package: { name: 'not-endpoint', title: 'Other', version: '1.0.0' },
    });

    await callRoute();

    expectNotFound();
  });

  it('responds with 404 when the policy is not visible in the current space', async () => {
    fleetServices.ensureInCurrentSpace.mockRejectedValue(
      new NotFoundError(`Integration policy ID(s) not found: [${PACKAGE_POLICY_ID}]`)
    );

    await callRoute();

    expectNotFound();
  });

  it('reads the metadata of exactly the referenced keys in one call', async () => {
    fleetServices.packagePolicy.get.mockResolvedValue(
      buildPolicy([storedProvider, missingProvider, notFoundProvider])
    );

    await callRoute();

    expect(keyClient.getKeyMetadata).toHaveBeenCalledTimes(1);
    expect(keyClient.getKeyMetadata).toHaveBeenCalledWith(['key-stored', 'key-not-found']);
  });

  it('does not read key metadata when no provider references a key', async () => {
    fleetServices.packagePolicy.get.mockResolvedValue(buildPolicy([missingProvider]));

    await callRoute();

    expect(keyClient.getKeyMetadata).not.toHaveBeenCalled();
    expect(httpResponseMock.ok).toHaveBeenCalledWith({
      body: { items: [{ provider_id: 'missing', status: 'missing' }] },
    });
  });

  it('responds with 500 when reading key metadata fails', async () => {
    keyClient.getKeyMetadata.mockRejectedValue(
      new Error('Unable to read export provider key [id=key-stored]: boom')
    );

    await callRoute();

    expect(httpResponseMock.ok).not.toHaveBeenCalled();
    expect(httpResponseMock.customError).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 500 })
    );

    const body = httpResponseMock.customError.mock.calls[0][0]?.body;
    const message = body instanceof Error ? body.message : '';
    const serialized = `${message} ${JSON.stringify(body)}`;

    expect(message).toBe(
      `Unable to read the storage account keys of Elastic Defend policy [${PACKAGE_POLICY_ID}]`
    );
    expect(serialized).not.toContain('key-stored');
    expect(serialized).not.toContain('boom');
  });

  it('does not read key metadata when encryption is unavailable', async () => {
    keyClient.isEncryptionAvailable.mockReturnValue(false);
    fleetServices.packagePolicy.get.mockResolvedValue(
      buildPolicy([storedProvider, missingProvider, notFoundProvider])
    );

    await callRoute();

    expect(keyClient.getKeyMetadata).not.toHaveBeenCalled();
    expect(httpResponseMock.ok).toHaveBeenCalledWith({
      body: {
        items: [
          { provider_id: 'stored', status: 'unusable', reason: 'encryption_unavailable' },
          { provider_id: 'missing', status: 'missing' },
          { provider_id: 'not-found', status: 'unusable', reason: 'encryption_unavailable' },
        ],
      },
    });
  });

  it('responds with 200 for a managed policy', async () => {
    fleetServices.packagePolicy.get.mockResolvedValue({
      ...buildPolicy([storedProvider]),
      is_managed: true,
    });

    await callRoute();

    expect(httpResponseMock.ok).toHaveBeenCalledWith({
      body: { items: [{ provider_id: 'stored', status: 'stored' }] },
    });
  });

  describe('with a mix of statuses', () => {
    beforeEach(() => {
      fleetServices.packagePolicy.get.mockResolvedValue(
        buildPolicy([
          storedProvider,
          missingProvider,
          otherPolicyProvider,
          notFoundProvider,
          otherDestinationProvider,
        ])
      );
      keyClient.getKeyMetadata.mockResolvedValue(
        new Map([
          ['key-stored', buildMetadata(storedProvider, 'key-stored')],
          [
            'key-other-policy',
            buildMetadata(otherPolicyProvider, 'key-other-policy', {
              package_policy_id: OTHER_POLICY_ID,
            }),
          ],
          [
            'key-other-destination',
            buildMetadata(otherDestinationProvider, 'key-other-destination', {
              container: 'elsewhere',
            }),
          ],
        ])
      );
    });

    it('returns one item per provider, in provider order', async () => {
      await callRoute();

      expect(httpResponseMock.ok).toHaveBeenCalledWith({
        body: {
          items: [
            { provider_id: 'stored', status: 'stored' },
            { provider_id: 'missing', status: 'missing' },
            { provider_id: 'other-policy', status: 'unusable', reason: 'other_policy' },
            { provider_id: 'not-found', status: 'unusable', reason: 'key_not_found' },
            {
              provider_id: 'other-destination',
              status: 'unusable',
              reason: 'other_destination',
              destination_field: 'container',
            },
          ],
        },
      });
    });

    it('returns no key ids and not the other policy id', async () => {
      await callRoute();

      const serialized = JSON.stringify(httpResponseMock.ok.mock.calls[0][0]?.body);

      for (const forbidden of [
        'key-stored',
        'key-other-policy',
        'key-not-found',
        'key-other-destination',
        OTHER_POLICY_ID,
      ]) {
        expect(serialized).not.toContain(forbidden);
      }
    });
  });
});
