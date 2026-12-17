/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExceptionListSchema } from '@kbn/securitysolution-io-ts-list-types';
import { set } from '@kbn/safer-lodash-set';

import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import {
  elasticsearchServiceMock,
  httpServerMock,
  savedObjectsClientMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import {
  createNewPackagePolicyMock,
  deletePackagePolicyMock,
} from '@kbn/fleet-plugin/common/mocks';
import { cloudMock } from '@kbn/cloud-plugin/server/mocks';
import {
  policyFactory,
  policyFactoryWithoutPaidFeatures,
  policyFactoryWithoutPaidEnterpriseFeatures,
  DefaultPolicyNotificationMessage,
  DefaultPolicyRuleNotificationMessage,
} from '../../common/endpoint/models/policy_config';
import { buildManifestManagerMock } from '../endpoint/services/artifacts/manifest_manager/manifest_manager.mock';
import {
  getAgentPolicyCreateCallback,
  getAgentPolicyPostUpdateCallback,
  getAgentPolicyUpdateCallback,
  getPackagePolicyCreateCallback,
  getPackagePolicyDeleteCallback,
  getPackagePolicyPostCreateCallback,
  getPackagePolicyPostUpdateCallback,
  getPackagePolicyUpdateCallback,
} from './fleet_integration';
import type { KibanaRequest, Logger, RequestHandlerContext } from '@kbn/core/server';
import {
  ALL_PRODUCT_FEATURE_KEYS,
  ProductFeatureSecurityKey,
} from '@kbn/security-solution-features/keys';
import { requestContextMock } from '../lib/detection_engine/routes/__mocks__';
import { requestContextFactoryMock } from '../request_context_factory.mock';
import type { EndpointAppContextServiceStartContract } from '../endpoint/endpoint_app_context_services';
import {
  createMockEndpointAppContextService,
  createMockEndpointAppContextServiceStartContract,
} from '../endpoint/mocks';
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import { LicenseService } from '../../common/license';
import { Subject } from 'rxjs';
import type { ILicense } from '@kbn/licensing-types';
import { EndpointDocGenerator } from '../../common/endpoint/generate_data';
import type { ExportProvider, PolicyConfig, PolicyData } from '../../common/endpoint/types';
import {
  AntivirusRegistrationModes,
  DeviceControlAccessLevel,
  ProtectionModes,
} from '../../common/endpoint/types';
import { getExceptionListClientMock } from '@kbn/lists-plugin/server/services/exception_lists/exception_list_client.mock';
import { getExceptionListSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_schema.mock';
import type { ExceptionListClient } from '@kbn/lists-plugin/server';
import type { InternalArtifactCompleteSchema } from '../endpoint/schemas/artifacts';
import { ManifestManager } from '../endpoint/services/artifacts/manifest_manager';
import { getMockArtifacts, toArtifactRecords } from '../endpoint/lib/artifacts/mocks';
import { Manifest } from '../endpoint/lib/artifacts';
import type {
  NewPackagePolicy,
  PackagePolicy,
  UpdatePackagePolicy,
} from '@kbn/fleet-plugin/common/types/models';
import type { ManifestSchema } from '../../common/endpoint/schema/manifest';
import type {
  GetAgentPoliciesResponseItem,
  PackagePolicyConfigRecord,
  PostDeletePackagePoliciesResponse,
} from '@kbn/fleet-plugin/common';
import {
  LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
} from '@kbn/fleet-plugin/common';
import { createMockPolicyData } from '../endpoint/services/feature_usage/mocks';
import { ALL_ENDPOINT_ARTIFACT_LIST_IDS } from '../../common/endpoint/service/artifacts/constants';
import { ENDPOINT_ARTIFACT_LISTS } from '@kbn/securitysolution-list-constants';
import * as PolicyConfigHelpers from '../../common/endpoint/models/policy_config_helpers';
import {
  disableProtections,
  resetCustomNotifications,
} from '../../common/endpoint/models/policy_config_helpers';
import { setExportProviders } from '../../common/endpoint/models/export_providers';
import type { ProductFeaturesService } from '../lib/product_features_service/product_features_service';
import { createProductFeaturesServiceMock } from '../lib/product_features_service/mocks';
import * as moment from 'moment';
import type {
  PostAgentPolicyCreateCallback,
  PostPackagePolicyPostCreateCallback,
  PutPackagePolicyUpdateCallback,
} from '@kbn/fleet-plugin/server/types';
import type { EndpointMetadataService } from '../endpoint/services/metadata';
import { createEndpointMetadataServiceTestContextMock } from '../endpoint/services/metadata/mocks';
import { createPolicyDataStreamsIfNeeded as _createPolicyDataStreamsIfNeeded } from './handlers/create_policy_datastreams';
import { createTelemetryConfigProviderMock } from '../../common/telemetry_config/mocks';
import { FleetPackagePolicyGenerator } from '../../common/endpoint/data_generators/fleet_package_policy_generator';
import { RESPONSE_ACTIONS_SUPPORTED_INTEGRATION_TYPES } from '../../common/endpoint/service/response_actions/constants';
import { merge, pick } from 'lodash';
import { ENDPOINT_ACTIONS_INDEX, EXPORT_PROVIDER_KEY_ROUTE } from '../../common/endpoint/constants';
import type { ExportProviderKeyMetadata } from '../endpoint/lib/export_provider_keys';
import type { ExperimentalFeatures } from '../../common';
import type { IRequestContextFactory } from '../request_context_factory';
import { installEndpointSecurityPrebuiltRule as _installEndpointSecurityPrebuiltRule } from '../lib/detection_engine/prebuilt_rules/logic/integrations/install_endpoint_security_prebuilt_rule';

const installEndpointSecurityPrebuiltRuleMock = _installEndpointSecurityPrebuiltRule as jest.Mock;

jest.mock(
  '../lib/detection_engine/prebuilt_rules/logic/integrations/install_endpoint_security_prebuilt_rule',
  () => {
    const actualModule = jest.requireActual(
      '../lib/detection_engine/prebuilt_rules/logic/integrations/install_endpoint_security_prebuilt_rule'
    );

    return {
      ...actualModule,
      installEndpointSecurityPrebuiltRule: jest.fn(
        actualModule.installEndpointSecurityPrebuiltRule
      ),
    };
  }
);

jest.mock('uuid', () => ({
  v4: (): string => 'NEW_UUID',
}));

jest.mock('./handlers/create_policy_datastreams', () => {
  const actualModule = jest.requireActual('./handlers/create_policy_datastreams');

  return {
    ...actualModule,
    createPolicyDataStreamsIfNeeded: jest.fn(async () => {}),
  };
});

const createPolicyDataStreamsIfNeededMock =
  _createPolicyDataStreamsIfNeeded as unknown as jest.Mock;

describe('Fleet integrations', () => {
  let endpointAppContextStartContract: EndpointAppContextServiceStartContract;
  let req: KibanaRequest;
  let ctx: ReturnType<typeof requestContextMock.create>;
  const exceptionListClient: ExceptionListClient = getExceptionListClientMock();
  let licenseEmitter: Subject<ILicense>;
  let licenseService: LicenseService;
  const Platinum = licenseMock.createLicense({
    license: { type: 'platinum', mode: 'platinum', uid: 'updated-uid' },
  });
  const Gold = licenseMock.createLicense({
    license: { type: 'gold', mode: 'gold', uid: 'updated-uid' },
  });
  const Enterprise = licenseMock.createLicense({
    license: { type: 'enterprise', uid: 'updated-uid' },
  });
  const generator = new EndpointDocGenerator();
  const cloudService = cloudMock.createSetup();
  const telemetryConfigProviderMock = createTelemetryConfigProviderMock();
  let productFeaturesService: ProductFeaturesService;
  let endpointMetadataService: EndpointMetadataService;
  let logger: Logger;
  let experimentalFeatures: ExperimentalFeatures;

  beforeEach(() => {
    endpointAppContextStartContract = createMockEndpointAppContextServiceStartContract();
    ctx = requestContextMock.createTools().context;
    req = httpServerMock.createKibanaRequest();
    licenseEmitter = new Subject();
    licenseService = new LicenseService();
    licenseService.start(licenseEmitter);
    experimentalFeatures = {
      trustedDevices: true,
      linuxDnsEvents: true,
      customYaraSignaturesEnabled: true,
      linuxRansomwareProtection: true,
      endpointAiDataCollection: true,
      registryCredentialHardening: true,
    } as ExperimentalFeatures;
    productFeaturesService = endpointAppContextStartContract.productFeaturesService;

    const metadataMocks = createEndpointMetadataServiceTestContextMock();
    logger = metadataMocks.logger;
    endpointMetadataService = metadataMocks.endpointMetadataService;

    jest
      .spyOn(endpointMetadataService, 'getFleetEndpointPackagePolicy')
      .mockResolvedValue(createMockPolicyData());
  });

  afterEach(() => {
    licenseService.stop();
    licenseEmitter.complete();
    jest.clearAllMocks();
  });

  describe('package policy create callback', () => {
    let soClient: ReturnType<typeof savedObjectsClientMock.create>;
    let esClient: ReturnType<typeof elasticsearchServiceMock.createClusterClient>['asInternalUser'];
    let securitySolutionRequestContextFactory: jest.Mocked<IRequestContextFactory>;
    let endpointServicesMock: ReturnType<typeof createMockEndpointAppContextService>;

    const invokeCallback = async (manifestManager: ManifestManager): Promise<NewPackagePolicy> => {
      const callback = getPackagePolicyCreateCallback(
        logger,
        manifestManager,
        securitySolutionRequestContextFactory,
        endpointAppContextStartContract.alerting,
        licenseService,
        cloudService,
        productFeaturesService,
        telemetryConfigProviderMock,
        experimentalFeatures
      );

      return callback(
        createNewPackagePolicyMock(),
        soClient,
        esClient,
        requestContextMock.convertContext(ctx),
        req
      );
    };

    beforeEach(async () => {
      soClient = savedObjectsClientMock.create();
      esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      endpointServicesMock = createMockEndpointAppContextService();
      securitySolutionRequestContextFactory = requestContextFactoryMock.create();
      const reqContextMock = await securitySolutionRequestContextFactory.create(
        ctx as unknown as RequestHandlerContext,
        req
      );
      (reqContextMock.getEndpointService as jest.Mock).mockReturnValue(endpointServicesMock);
      securitySolutionRequestContextFactory.create.mockReturnValue(Promise.resolve(reqContextMock));
    });

    describe('export provider and overrides pre-checks', () => {
      const provider = {
        id: 'azure-1',
        type: 'azure_blob',
        account_name: 'acct',
        container: 'dumps',
      } as const;

      const buildCallback = () =>
        getPackagePolicyCreateCallback(
          logger,
          buildManifestManagerMock(),
          securitySolutionRequestContextFactory,
          endpointAppContextStartContract.alerting,
          licenseService,
          cloudService,
          productFeaturesService,
          telemetryConfigProviderMock,
          experimentalFeatures
        );

      const createPackagePolicyWithCredentials = (): NewPackagePolicy => ({
        ...createNewPackagePolicyMock(),
        inputs: [
          {
            type: 'endpoint',
            enabled: true,
            streams: [],
            config: {
              policy: {
                value: setExportProviders(policyFactory(), [
                  { ...provider, credentials: { type: 'account_key', key_id: 'key-1' } },
                ]),
              },
            },
          },
        ],
      });

      beforeEach(() => {
        experimentalFeatures = { ...experimentalFeatures, responseActionsEndpointFileExport: true };
      });

      it.each<[string, boolean, Record<string, unknown>]>([
        [
          'the nested form, with a request',
          true,
          { policy: { windows: { response_actions: {} } } },
        ],
        [
          'the nested form, without a request',
          false,
          { policy: { windows: { response_actions: {} } } },
        ],
        [
          'a literal dotted key for the whole "policy.windows.response_actions" path, with a request',
          true,
          { 'policy.windows.response_actions': { export_providers: [provider] } },
        ],
        [
          'a literal dotted key for the whole "policy.windows.response_actions" path, without a request',
          false,
          { 'policy.windows.response_actions': { export_providers: [provider] } },
        ],
        [
          'a literal dotted key for "windows.response_actions", with a request',
          true,
          { policy: { 'windows.response_actions': { export_providers: [provider] } } },
        ],
        [
          'a literal dotted key for "windows.response_actions", without a request',
          false,
          { policy: { 'windows.response_actions': { export_providers: [provider] } } },
        ],
      ])(
        'rejects response_actions in overrides, %s',
        async (_, withRequest, endpointInputOverride) => {
          const newPackagePolicy = {
            ...createNewPackagePolicyMock(),
            overrides: { inputs: { endpoint: endpointInputOverride } },
          };

          await expect(
            buildCallback()(
              newPackagePolicy,
              soClient,
              esClient,
              withRequest ? requestContextMock.convertContext(ctx) : undefined,
              withRequest ? req : undefined
            )
          ).rejects.toMatchObject({
            statusCode: 400,
            apiPassThrough: true,
            message: `Package policy overrides can't set response_actions`,
          });
        }
      );

      it('rejects credentials on a provider without a request', async () => {
        await expect(
          buildCallback()(createPackagePolicyWithCredentials(), soClient, esClient)
        ).rejects.toMatchObject({
          statusCode: 400,
          apiPassThrough: true,
          message:
            `export_providers[0] "azure-1": credentials can't be set when the policy is created; ` +
            `set the key with PUT ${EXPORT_PROVIDER_KEY_ROUTE}`,
        });
      });

      it('replaces a provider with credentials by the default policy with a request', async () => {
        const packagePolicy = await buildCallback()(
          createPackagePolicyWithCredentials(),
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );
        const policy: PolicyConfig = packagePolicy.inputs[0].config!.policy.value;

        for (const os of ['windows', 'mac', 'linux'] as const) {
          expect(policy[os]).not.toHaveProperty('response_actions');
        }
      });

      describe('when the feature flag is off', () => {
        beforeEach(() => {
          experimentalFeatures = {
            ...experimentalFeatures,
            responseActionsEndpointFileExport: false,
          };
        });

        it.each<[string, boolean]>([
          ['with a request', true],
          ['without a request', false],
        ])('leaves response_actions in overrides alone, %s', async (_, withRequest) => {
          const overrides = {
            inputs: { endpoint: { policy: { windows: { response_actions: {} } } } },
          };

          const packagePolicy = await buildCallback()(
            { ...createNewPackagePolicyMock(), overrides },
            soClient,
            esClient,
            withRequest ? requestContextMock.convertContext(ctx) : undefined,
            withRequest ? req : undefined
          );

          expect(packagePolicy.overrides).toEqual(overrides);
        });

        it('strips a provider with credentials without a request', async () => {
          const packagePolicy = await buildCallback()(
            createPackagePolicyWithCredentials(),
            soClient,
            esClient
          );
          const policy: PolicyConfig = packagePolicy.inputs[0].config!.policy.value;

          for (const os of ['windows', 'mac', 'linux'] as const) {
            expect(policy[os]).not.toHaveProperty('response_actions');
          }
        });
      });
    });

    describe('SIEM rule install', () => {
      it('should call utility to install SIEM prebuilt rule', async () => {
        await invokeCallback(buildManifestManagerMock());

        expect(installEndpointSecurityPrebuiltRuleMock).toHaveBeenCalled();
      });

      it('should not call utility to install SIEM prebuilt rule when server config setting is enabled', async () => {
        (endpointServicesMock.getServerConfigValue as jest.Mock).mockReturnValue(true);
        await invokeCallback(buildManifestManagerMock());

        expect(installEndpointSecurityPrebuiltRuleMock).not.toHaveBeenCalled();
      });
    });

    describe('Artifacts manifest initialisation', () => {
      const createNewEndpointPolicyInput = (
        manifest: ManifestSchema,
        license = 'platinum',
        cloud = cloudService.isCloudEnabled,
        licenseUuid = 'updated-uid',
        clusterUuid = '',
        clusterName = '',
        isServerlessEnabled = cloudService.isServerlessEnabled,
        isTelemetryEnabled = true
      ) => ({
        type: 'endpoint',
        enabled: true,
        streams: [],
        config: {
          integration_config: {},
          policy: {
            value: disableProtections(
              policyFactory({
                license,
                cloud,
                licenseUuid,
                clusterUuid,
                clusterName,
                serverless: isServerlessEnabled,
                isGlobalTelemetryEnabled: isTelemetryEnabled,
              })
            ),
          },
          artifact_manifest: { value: manifest },
        },
      });

      const TEST_POLICY_ID_1 = 'c6d16e42-c32d-4dce-8a88-113cfe276ad1';
      const TEST_POLICY_ID_2 = '93c46720-c217-11ea-9906-b5b8a21b268e';
      const ARTIFACT_NAME_EXCEPTIONS_MACOS = 'endpoint-exceptionlist-macos-v1';
      const ARTIFACT_NAME_TRUSTED_APPS_MACOS = 'endpoint-trustlist-macos-v1';
      const ARTIFACT_NAME_TRUSTED_APPS_WINDOWS = 'endpoint-trustlist-windows-v1';
      let ARTIFACT_EXCEPTIONS_MACOS: InternalArtifactCompleteSchema;
      let ARTIFACT_EXCEPTIONS_WINDOWS: InternalArtifactCompleteSchema;
      let ARTIFACT_TRUSTED_APPS_MACOS: InternalArtifactCompleteSchema;
      let ARTIFACT_TRUSTED_APPS_WINDOWS: InternalArtifactCompleteSchema;

      beforeAll(async () => {
        const artifacts = await getMockArtifacts();
        ARTIFACT_EXCEPTIONS_MACOS = artifacts[0];
        ARTIFACT_EXCEPTIONS_WINDOWS = artifacts[1];
        ARTIFACT_TRUSTED_APPS_MACOS = artifacts[3];
        ARTIFACT_TRUSTED_APPS_WINDOWS = artifacts[4];
      });

      beforeEach(() => {
        licenseEmitter.next(Platinum); // set license level to platinum
      });

      test('default manifest is taken when there is none and there are errors building new one', async () => {
        const manifestManager = buildManifestManagerMock();
        manifestManager.getLastComputedManifest = jest.fn().mockResolvedValue(null);
        manifestManager.buildNewManifest = jest.fn().mockRejectedValue(new Error());

        expect((await invokeCallback(manifestManager)).inputs[0]).toStrictEqual(
          createNewEndpointPolicyInput({
            artifacts: {},
            manifest_version: '1.0.0',
            schema_version: 'v1',
          })
        );

        expect(manifestManager.buildNewManifest).toHaveBeenCalledWith();
        expect(manifestManager.pushArtifacts).not.toHaveBeenCalled();
        expect(manifestManager.commit).not.toHaveBeenCalled();
      });

      test('default manifest is taken when there is none and there are errors pushing artifacts', async () => {
        const newManifest = ManifestManager.createDefaultManifest();
        newManifest.addEntry(ARTIFACT_EXCEPTIONS_MACOS);

        const manifestManager = buildManifestManagerMock();
        manifestManager.getLastComputedManifest = jest.fn().mockResolvedValue(null);
        manifestManager.buildNewManifest = jest.fn().mockResolvedValue(newManifest);
        manifestManager.pushArtifacts = jest.fn().mockResolvedValue([new Error()]);

        expect((await invokeCallback(manifestManager)).inputs[0]).toStrictEqual(
          createNewEndpointPolicyInput({
            artifacts: {},
            manifest_version: '1.0.0',
            schema_version: 'v1',
          })
        );

        expect(manifestManager.buildNewManifest).toHaveBeenCalledWith();
        expect(manifestManager.pushArtifacts).toHaveBeenCalledWith(
          [ARTIFACT_EXCEPTIONS_MACOS],
          newManifest
        );
        expect(manifestManager.commit).not.toHaveBeenCalled();
      });

      test('default manifest is taken when there is none and there are errors commiting manifest', async () => {
        const newManifest = ManifestManager.createDefaultManifest();
        newManifest.addEntry(ARTIFACT_EXCEPTIONS_MACOS);

        const manifestManager = buildManifestManagerMock();
        manifestManager.getLastComputedManifest = jest.fn().mockResolvedValue(null);
        manifestManager.buildNewManifest = jest.fn().mockResolvedValue(newManifest);
        manifestManager.pushArtifacts = jest.fn().mockResolvedValue([]);
        manifestManager.commit = jest.fn().mockRejectedValue(new Error());

        expect((await invokeCallback(manifestManager)).inputs[0]).toStrictEqual(
          createNewEndpointPolicyInput({
            artifacts: {},
            manifest_version: '1.0.0',
            schema_version: 'v1',
          })
        );

        expect(manifestManager.buildNewManifest).toHaveBeenCalledWith();
        expect(manifestManager.pushArtifacts).toHaveBeenCalledWith(
          [ARTIFACT_EXCEPTIONS_MACOS],
          newManifest
        );
        expect(manifestManager.commit).toHaveBeenCalledWith(newManifest);
      });

      test('manifest is created successfuly when there is none', async () => {
        const newManifest = ManifestManager.createDefaultManifest();
        newManifest.addEntry(ARTIFACT_EXCEPTIONS_MACOS);
        newManifest.addEntry(ARTIFACT_TRUSTED_APPS_MACOS);

        const manifestManager = buildManifestManagerMock();
        manifestManager.getLastComputedManifest = jest.fn().mockResolvedValue(null);
        manifestManager.buildNewManifest = jest.fn().mockResolvedValue(newManifest);
        manifestManager.pushArtifacts = jest.fn().mockResolvedValue([]);
        manifestManager.commit = jest.fn().mockResolvedValue(null);

        expect((await invokeCallback(manifestManager)).inputs[0]).toStrictEqual(
          createNewEndpointPolicyInput({
            artifacts: toArtifactRecords({
              [ARTIFACT_NAME_EXCEPTIONS_MACOS]: ARTIFACT_EXCEPTIONS_MACOS,
              [ARTIFACT_NAME_TRUSTED_APPS_MACOS]: ARTIFACT_TRUSTED_APPS_MACOS,
            }),
            manifest_version: '1.0.0',
            schema_version: 'v1',
          })
        );

        expect(manifestManager.buildNewManifest).toHaveBeenCalledWith();
        expect(manifestManager.pushArtifacts).toHaveBeenCalledWith(
          [ARTIFACT_EXCEPTIONS_MACOS, ARTIFACT_TRUSTED_APPS_MACOS],
          newManifest
        );
        expect(manifestManager.commit).toHaveBeenCalledWith(newManifest);
      });

      test('policy is updated with only default entries from manifest', async () => {
        const manifest = new Manifest({ soVersion: '1.0.1', semanticVersion: '1.0.1' });
        manifest.addEntry(ARTIFACT_EXCEPTIONS_MACOS);
        manifest.addEntry(ARTIFACT_EXCEPTIONS_WINDOWS, TEST_POLICY_ID_1);
        manifest.addEntry(ARTIFACT_TRUSTED_APPS_MACOS, TEST_POLICY_ID_2);
        manifest.addEntry(ARTIFACT_TRUSTED_APPS_WINDOWS);

        const manifestManager = buildManifestManagerMock();
        manifestManager.getLastComputedManifest = jest.fn().mockResolvedValue(manifest);

        expect((await invokeCallback(manifestManager)).inputs[0]).toStrictEqual(
          createNewEndpointPolicyInput({
            artifacts: toArtifactRecords({
              [ARTIFACT_NAME_EXCEPTIONS_MACOS]: ARTIFACT_EXCEPTIONS_MACOS,
              [ARTIFACT_NAME_TRUSTED_APPS_WINDOWS]: ARTIFACT_TRUSTED_APPS_WINDOWS,
            }),
            manifest_version: '1.0.1',
            schema_version: 'v1',
          })
        );

        expect(manifestManager.buildNewManifest).not.toHaveBeenCalled();
        expect(manifestManager.pushArtifacts).not.toHaveBeenCalled();
        expect(manifestManager.commit).not.toHaveBeenCalled();
      });

      it('should correctly set meta.billable', async () => {
        const isBillablePolicySpy = jest.spyOn(PolicyConfigHelpers, 'isBillablePolicy');
        isBillablePolicySpy.mockReturnValue(false);
        const manifestManager = buildManifestManagerMock();

        let packagePolicy = await invokeCallback(manifestManager);
        expect(isBillablePolicySpy).toHaveBeenCalled();
        expect(packagePolicy.inputs[0].config!.policy.value.meta.billable).toBe(false);

        isBillablePolicySpy.mockReset();
        isBillablePolicySpy.mockReturnValue(true);
        packagePolicy = await invokeCallback(manifestManager);
        expect(isBillablePolicySpy).toHaveBeenCalled();
        expect(packagePolicy.inputs[0].config!.policy.value.meta.billable).toBe(true);

        isBillablePolicySpy.mockRestore();
      });

      it.each([false, true])(
        'should correctly set `global_telemetry_enabled` to %s',
        async (targetValue) => {
          const manifestManager = buildManifestManagerMock();
          telemetryConfigProviderMock.getIsOptedIn.mockReturnValue(targetValue);

          const packagePolicy = await invokeCallback(manifestManager);

          const policyConfig: PolicyConfig = packagePolicy.inputs[0].config!.policy.value;
          expect(policyConfig.global_telemetry_enabled).toBe(targetValue);
        }
      );

      it('should remove Linux DNS events when linuxDnsEvents feature flag is disabled', async () => {
        // @ts-expect-error write to readonly property for testing
        experimentalFeatures.linuxDnsEvents = false;
        const manifestManager = buildManifestManagerMock();

        const packagePolicy = await invokeCallback(manifestManager);

        expect(packagePolicy.inputs[0].config!.policy.value.linux.events.dns).toBeUndefined();
      });
    });

    describe('export providers without a request context', () => {
      // Without a request context, the incoming policy is kept instead of being replaced by the defaults
      const invokeWithoutRequest = (
        policyValue: PolicyConfig,
        otherConfig: PackagePolicyConfigRecord = {}
      ): Promise<NewPackagePolicy> => {
        const callback = getPackagePolicyCreateCallback(
          logger,
          buildManifestManagerMock(),
          securitySolutionRequestContextFactory,
          endpointAppContextStartContract.alerting,
          licenseService,
          cloudService,
          productFeaturesService,
          telemetryConfigProviderMock,
          experimentalFeatures
        );

        return callback(
          {
            ...createNewPackagePolicyMock(),
            inputs: [
              {
                type: 'endpoint',
                enabled: true,
                streams: [],
                config: { ...otherConfig, policy: { value: policyValue } },
              },
            ],
          },
          soClient,
          esClient
        );
      };

      const provider = {
        id: 'azure-1',
        type: 'azure_blob',
        account_name: 'acct',
        container: 'dumps',
      } as const;
      // `set()` with an array path writes a literal (dotted) key instead of expanding it
      const dottedKeyCases: Array<[string, string[], unknown]> = [
        [
          'windows.response_actions',
          ['windows.response_actions'],
          { export_providers: [provider] },
        ],
        [
          'response_actions.export_providers',
          ['linux', 'response_actions.export_providers'],
          [provider],
        ],
      ];
      const responseActionsConfigKey = {
        'policy.windows.response_actions': { value: { export_providers: [provider] } },
      };

      describe('when export providers are enabled', () => {
        beforeEach(() => {
          licenseEmitter.next(Enterprise);
          experimentalFeatures = {
            ...experimentalFeatures,
            responseActionsEndpointFileExport: true,
          };
        });

        it('should reject an input config key that sets response_actions', async () => {
          await expect(
            invokeWithoutRequest(policyFactory(), responseActionsConfigKey)
          ).rejects.toMatchObject({
            statusCode: 400,
            apiPassThrough: true,
            message:
              'response_actions can\'t be set through the input config key "policy.windows.response_actions"',
          });
        });

        it('should reject invalid export providers', async () => {
          await expect(
            invokeWithoutRequest(
              setExportProviders(policyFactory(), [
                { ...provider, service_url: 'https://example.com' },
              ])
            )
          ).rejects.toMatchObject({
            statusCode: 400,
            apiPassThrough: true,
            message:
              'export_providers[0] "azure-1": service_url must be an Azure Blob Storage endpoint (*.blob.core.windows.net, *.blob.core.usgovcloudapi.net or *.blob.core.chinacloudapi.cn)',
          });
        });

        it('should reject export providers below an Enterprise license', async () => {
          licenseEmitter.next(Platinum);

          await expect(
            invokeWithoutRequest(setExportProviders(policyFactory(), [provider]))
          ).rejects.toMatchObject({
            statusCode: 403,
            apiPassThrough: true,
            message: 'Platinum license does not support this action. Please upgrade your license.',
          });
        });

        it('should not check the rest of the policy against the license', async () => {
          licenseEmitter.next(Gold);
          const policyValue = policyFactory();

          const packagePolicy = await invokeWithoutRequest(policyValue);

          expect(packagePolicy.inputs[0].config!.policy.value).toBe(policyValue);
        });

        it.each(dottedKeyCases)('should reject the dotted key %s', async (key, path, value) => {
          await expect(
            invokeWithoutRequest(set(policyFactory(), path, value))
          ).rejects.toMatchObject({
            statusCode: 400,
            apiPassThrough: true,
            message: `response_actions can't be set with a dotted key ("${key}")`,
          });
        });

        it('should return the incoming policy as it is when it has no dotted keys', async () => {
          const policyValue = setExportProviders(policyFactory(), [provider]);

          const packagePolicy = await invokeWithoutRequest(policyValue);

          expect(packagePolicy.inputs[0].config!.policy.value).toBe(policyValue);
        });
      });

      describe.each<[string, () => void]>([
        [
          'the feature flag is off',
          () => {
            experimentalFeatures = {
              ...experimentalFeatures,
              responseActionsEndpointFileExport: false,
            };
          },
        ],
        [
          'the endpointResponseActions product feature is disabled',
          () => {
            experimentalFeatures = {
              ...experimentalFeatures,
              responseActionsEndpointFileExport: true,
            };
            productFeaturesService = createProductFeaturesServiceMock(
              ALL_PRODUCT_FEATURE_KEYS.filter((key) => key !== 'endpoint_response_actions')
            );
          },
        ],
      ])('when %s', (_, setUp) => {
        beforeEach(() => {
          setUp();
        });

        it.each(dottedKeyCases)(
          'should remove the dotted key %s without an error',
          async (_key, path, value) => {
            const packagePolicy = await invokeWithoutRequest(set(policyFactory(), path, value));

            expect(packagePolicy.inputs[0].config!.policy.value).not.toHaveProperty(path);
          }
        );

        it('should remove export providers from every OS', async () => {
          const packagePolicy = await invokeWithoutRequest(
            setExportProviders(policyFactory(), [provider])
          );
          const policy: PolicyConfig = packagePolicy.inputs[0].config!.policy.value;

          for (const os of ['windows', 'mac', 'linux'] as const) {
            expect(policy[os]).not.toHaveProperty('response_actions');
          }
        });

        it('should remove an input config key that sets response_actions without an error', async () => {
          const packagePolicy = await invokeWithoutRequest(
            policyFactory(),
            responseActionsConfigKey
          );

          expect(packagePolicy.inputs[0].config).not.toHaveProperty([
            'policy.windows.response_actions',
          ]);
          expect(packagePolicy.inputs[0].config!.policy.value).toEqual(policyFactory());
        });
      });
    });
  });

  describe('package policy post create callback', () => {
    let soClient: ReturnType<typeof savedObjectsClientMock.create>;
    let esClient: ElasticsearchClientMock;
    let callback: PostPackagePolicyPostCreateCallback;
    let policyConfig: PackagePolicy;
    let endpointAppContextServiceMock: ReturnType<typeof createMockEndpointAppContextService>;

    beforeEach(() => {
      soClient = savedObjectsClientMock.create();
      esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      endpointAppContextServiceMock = createMockEndpointAppContextService();
      jest.clearAllMocks();
      endpointAppContextServiceMock.getExceptionListsClient.mockReturnValue(exceptionListClient);
      callback = getPackagePolicyPostCreateCallback(endpointAppContextServiceMock);
      policyConfig = generator.generatePolicyPackagePolicy() as PackagePolicy;
      // By default, simulate that the event filter list does not exist
      (exceptionListClient.getExceptionList as jest.Mock).mockResolvedValue(null);
      (exceptionListClient.createExceptionList as jest.Mock).mockResolvedValue({});
      (exceptionListClient.createExceptionListItem as jest.Mock).mockResolvedValue({});
    });

    it('should create the Endpoint Event Filters List and add the correct Event Filters List Item attached to the policy given nonInteractiveSession parameter on integration config eventFilters', async () => {
      const integrationConfig = {
        type: 'cloud',
        eventFilters: {
          nonInteractiveSession: true,
        },
      };

      policyConfig.inputs[0]!.config!.integration_config = {
        value: integrationConfig,
      };
      const postCreatedPolicyConfig = await callback(
        policyConfig,
        soClient,
        esClient,
        requestContextMock.convertContext(ctx),
        req
      );

      // Wait for all async code in createEventFilters to complete
      await new Promise(process.nextTick);

      expect(exceptionListClient.createExceptionList).toHaveBeenCalledWith(
        expect.objectContaining({
          listId: ENDPOINT_ARTIFACT_LISTS.eventFilters.id,
          meta: undefined,
        })
      );

      expect(exceptionListClient.createExceptionListItem).toHaveBeenCalledWith(
        expect.objectContaining({
          listId: ENDPOINT_ARTIFACT_LISTS.eventFilters.id,
          tags: [`policy:${postCreatedPolicyConfig.id}`],
          osTypes: ['linux'],
          entries: [
            {
              field: 'process.entry_leader.interactive',
              operator: 'included',
              type: 'match',
              value: 'false',
            },
          ],
          itemId: 'NEW_UUID',
          namespaceType: 'agnostic',
          meta: undefined,
        })
      );
    });

    it('should NOT create the Event Filters List if it already exists, but should add the Event Filters List Item', async () => {
      const integrationConfig = {
        type: 'cloud',
        eventFilters: {
          nonInteractiveSession: true,
        },
      };

      policyConfig.inputs[0]!.config!.integration_config = {
        value: integrationConfig,
      };

      // Mock getExceptionList to return a non-null value (list already exists)
      (exceptionListClient.getExceptionList as jest.Mock).mockResolvedValue({
        id: 'existing-list-id',
        listId: ENDPOINT_ARTIFACT_LISTS.eventFilters.id,
      });

      const postCreatedPolicyConfig = await callback(
        policyConfig,
        soClient,
        esClient,
        requestContextMock.convertContext(ctx),
        req
      );

      // Should NOT attempt to create the list
      expect(exceptionListClient.createExceptionList).not.toHaveBeenCalled();
      // Should still create the event filter item
      expect(exceptionListClient.createExceptionListItem).toHaveBeenCalledWith(
        expect.objectContaining({
          listId: ENDPOINT_ARTIFACT_LISTS.eventFilters.id,
          tags: [`policy:${postCreatedPolicyConfig.id}`],
          osTypes: ['linux'],
          entries: [
            {
              field: 'process.entry_leader.interactive',
              operator: 'included',
              type: 'match',
              value: 'false',
            },
          ],
          itemId: 'NEW_UUID',
          namespaceType: 'agnostic',
          meta: undefined,
        })
      );
    });

    it('should not call Event Filters List and Event Filters List Item if nonInteractiveSession parameter is not present on integration config eventFilters', async () => {
      const integrationConfig = {
        type: 'cloud',
      };

      policyConfig.inputs[0]!.config!.integration_config = {
        value: integrationConfig,
      };
      const postCreatedPolicyConfig = await callback(
        policyConfig,
        soClient,
        esClient,
        requestContextMock.convertContext(ctx),
        req
      );

      expect(exceptionListClient.createExceptionList).not.toHaveBeenCalled();

      expect(exceptionListClient.createExceptionListItem).not.toHaveBeenCalled();

      expect(postCreatedPolicyConfig.inputs[0]!.config!.integration_config.value).toEqual(
        integrationConfig
      );
    });

    it('should call `createPolicyDatastreamsIfNeeded`', async () => {
      await callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req);

      expect(createPolicyDataStreamsIfNeededMock).toHaveBeenCalled();
    });
  });

  describe('agent policy update callback', () => {
    it('ProductFeature disabled - returns an error if higher tier features are turned on in the policy', async () => {
      productFeaturesService = createProductFeaturesServiceMock(
        ALL_PRODUCT_FEATURE_KEYS.filter(
          (key) => key !== ProductFeatureSecurityKey.endpointAgentTamperProtection
        )
      );
      const callback = getAgentPolicyUpdateCallback(logger, productFeaturesService);

      const policyConfig = generator.generateAgentPolicy();
      policyConfig.is_protected = true;

      await expect(() => callback(policyConfig)).rejects.toThrow(
        'Agent Tamper Protection is not allowed in current environment'
      );
    });
    it('ProductFeature disabled - returns agent policy if higher tier features are turned off in the policy', async () => {
      productFeaturesService = createProductFeaturesServiceMock(
        ALL_PRODUCT_FEATURE_KEYS.filter(
          (key) => key !== ProductFeatureSecurityKey.endpointAgentTamperProtection
        )
      );
      const callback = getAgentPolicyUpdateCallback(logger, productFeaturesService);

      const policyConfig = generator.generateAgentPolicy();

      const updatedPolicyConfig = await callback(policyConfig);

      expect(updatedPolicyConfig).toEqual(policyConfig);
    });
    it('ProductFeature enabled - returns agent policy if higher tier features are turned on in the policy', async () => {
      const callback = getAgentPolicyUpdateCallback(logger, productFeaturesService);

      const policyConfig = generator.generateAgentPolicy();
      policyConfig.is_protected = true;

      const updatedPolicyConfig = await callback(policyConfig);

      expect(updatedPolicyConfig).toEqual(policyConfig);
    });
    it('ProductFeature enabled - returns agent policy if higher tier features are turned off in the policy', async () => {
      const callback = getAgentPolicyUpdateCallback(logger, productFeaturesService);
      const policyConfig = generator.generateAgentPolicy();

      const updatedPolicyConfig = await callback(policyConfig);

      expect(updatedPolicyConfig).toEqual(policyConfig);
    });
  });

  describe('agent policy create callback', () => {
    let callback: PostAgentPolicyCreateCallback;
    let policyConfig: GetAgentPoliciesResponseItem;

    beforeEach(() => {
      callback = getAgentPolicyCreateCallback(logger, productFeaturesService);
      policyConfig = generator.generateAgentPolicy();
    });

    it('ProductFeature disabled - returns an error if higher tier features are turned on in the policy', async () => {
      productFeaturesService = createProductFeaturesServiceMock(
        ALL_PRODUCT_FEATURE_KEYS.filter(
          (key) => key !== ProductFeatureSecurityKey.endpointAgentTamperProtection
        )
      );
      callback = getAgentPolicyCreateCallback(logger, productFeaturesService);
      policyConfig.is_protected = true;

      await expect(() => callback(policyConfig)).rejects.toThrow(
        'Agent Tamper Protection is not allowed in current environment'
      );
    });

    it('ProductFeature disabled - returns agent policy if higher tier features are turned off in the policy', async () => {
      productFeaturesService = createProductFeaturesServiceMock(
        ALL_PRODUCT_FEATURE_KEYS.filter(
          (key) => key !== ProductFeatureSecurityKey.endpointAgentTamperProtection
        )
      );
      callback = getAgentPolicyCreateCallback(logger, productFeaturesService);
      const updatedPolicyConfig = await callback(policyConfig);

      expect(updatedPolicyConfig).toEqual(policyConfig);
    });

    it('ProductFeature enabled - returns agent policy if higher tier features are turned on in the policy', async () => {
      policyConfig.is_protected = true;
      const updatedPolicyConfig = await callback(policyConfig);

      expect(updatedPolicyConfig).toEqual(policyConfig);
    });

    it('ProductFeature enabled - returns agent policy if higher tier features are turned off in the policy', async () => {
      const updatedPolicyConfig = await callback(policyConfig);

      expect(updatedPolicyConfig).toEqual(policyConfig);
    });
  });

  describe('package policy update callback', () => {
    let endpointAppContextServiceMock: ReturnType<typeof createMockEndpointAppContextService>;

    beforeEach(() => {
      endpointAppContextServiceMock = createMockEndpointAppContextService();
      endpointAppContextServiceMock.getExceptionListsClient.mockReturnValue(exceptionListClient);
      endpointAppContextServiceMock.getLicenseService.mockReturnValue(licenseService);
      (
        endpointAppContextServiceMock.getInternalFleetServices().packagePolicy.get as jest.Mock
      ).mockResolvedValue(createMockPolicyData());
    });

    describe('when the license is below platinum', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

      beforeEach(() => {
        licenseEmitter.next(Gold); // set license level to gold
      });
      it('returns an error if paid features are turned on in the policy', async () => {
        const mockPolicy = policyFactory(); // defaults with paid features on
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;
        await expect(() =>
          callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
        ).rejects.toThrow(
          'Gold license does not support this action. Please upgrade your license.'
        );
      });
      it('updates successfully if no paid features are turned on in the policy', async () => {
        const mockPolicy = policyFactoryWithoutPaidFeatures();
        mockPolicy.windows.malware.mode = ProtectionModes.detect;
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;
        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );
        expect(updatedPolicyConfig.inputs[0]!.config!.policy.value).toEqual(mockPolicy);
      });
    });

    describe('when the license is at least enterprise', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

      beforeEach(() => {
        licenseEmitter.next(Enterprise); // set license level to enterprise
      });

      it('resolves an update with absent macOS ransomware settings', async () => {
        const mockPolicy = policyFactory();
        Reflect.deleteProperty(mockPolicy.mac, 'ransomware');
        Reflect.deleteProperty(mockPolicy.mac.popup, 'ransomware');
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        await expect(
          callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
        ).resolves.toBeDefined();
      });

      it('should throw if endpointProtectionUpdates productFeature is disabled and user modifies global_manifest_version', async () => {
        productFeaturesService = createProductFeaturesServiceMock(
          ALL_PRODUCT_FEATURE_KEYS.filter((key) => key !== 'endpoint_protection_updates')
        );
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value.global_manifest_version = '2023-01-01';
        await expect(() =>
          callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
        ).rejects.toThrow(
          'To modify protection updates, you must add Endpoint Complete to your project.'
        );
      });

      it('should throw if endpointCustomNotification productFeature is disabled and user modifies popup.[protection].message', async () => {
        productFeaturesService = createProductFeaturesServiceMock(
          ALL_PRODUCT_FEATURE_KEYS.filter((key) => key !== 'endpoint_custom_notification')
        );
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value.windows.popup.ransomware.message = 'foo';
        await expect(() =>
          callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
        ).rejects.toThrow(
          'To customize the user notification, you must add Endpoint Protection Complete to your project.'
        );
      });

      it.each([
        {
          date: 'invalid',
          message: 'Invalid date format. Use "latest" or "YYYY-MM-DD" format. UTC time.',
        },
        {
          date: '2023-10-1',
          message: 'Invalid date format. Use "latest" or "YYYY-MM-DD" format. UTC time.',
        },
        {
          // Test exact "too far in the past" boundary - exactly 18 months ago (without +1 day)
          // This tests the precise boundary condition rather than an arbitrary old date
          date: moment.utc().subtract(18, 'months').format('YYYY-MM-DD'),
          message:
            'Global manifest version is too far in the past. Please use either "latest" or a date within the last 18 months. The earliest valid date is October 1, 2023, in UTC time.',
        },
        {
          date: '2100-10-01',
          message: `Global manifest version cannot be in the future. Latest selectable date is ${moment
            .utc()
            .subtract(1, 'day')
            .format('MMMM DD, YYYY')} UTC time.`,
        },
        {
          date: moment.utc().format('YYYY-MM-DD'),
          message: `Global manifest version cannot be in the future. Latest selectable date is ${moment
            .utc()
            .subtract(1, 'day')
            .format('MMMM DD, YYYY')} UTC time.`,
        },
        {
          date: 'latest',
        },
        {
          date: moment.utc().subtract(1, 'day').format('YYYY-MM-DD'), // Correct date
        },
        {
          // Test exact cutoff boundary with buffer to prevent flakiness around midnight
          // Add 30 minutes buffer to account for time elapsed between test setup and API call
          date: moment
            .utc()
            .add(30, 'minutes')
            .subtract(18, 'months')
            .add(1, 'day')
            .format('YYYY-MM-DD'),
        },
      ])(
        'should return bad request for invalid endpoint package policy global manifest values',
        async ({ date, message }) => {
          const mockPolicy = policyFactory(); // defaults with paid features on
          const callback = getPackagePolicyUpdateCallback(
            endpointAppContextServiceMock,
            cloudService,
            productFeaturesService,
            experimentalFeatures
          );
          const policyConfig = generator.generatePolicyPackagePolicy();
          policyConfig.inputs[0]!.config!.policy.value = {
            ...mockPolicy,
            global_manifest_version: date,
          };
          if (!message) {
            const updatedPolicyConfig = await callback(
              policyConfig,
              soClient,
              esClient,
              requestContextMock.convertContext(ctx),
              req
            );
            expect(updatedPolicyConfig.inputs[0]!.config!.policy.value).toEqual({
              ...mockPolicy,
              global_manifest_version: date,
            });
          } else {
            await expect(() =>
              callback(
                policyConfig,
                soClient,
                esClient,
                requestContextMock.convertContext(ctx),
                req
              )
            ).rejects.toThrow(message);
          }
        }
      );
    });

    describe('when the license is at least platinum', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

      beforeEach(() => {
        licenseEmitter.next(Platinum); // set license level to platinum
      });

      it.each([
        {
          date: '2100-10-01',
          message: 'Platinum license does not support this action. Please upgrade your license.',
        },
        {
          date: moment.utc().subtract(1, 'day').format('YYYY-MM-DD'), // Correct date
          message: 'Platinum license does not support this action. Please upgrade your license.',
        },
        {
          date: 'latest',
        },
      ])(
        'should return bad request for invalid endpoint package policy global manifest values',
        async ({ date, message }) => {
          const mockPolicy = policyFactoryWithoutPaidEnterpriseFeatures(); // Use platinum-compatible policy
          const callback = getPackagePolicyUpdateCallback(
            endpointAppContextServiceMock,
            cloudService,
            productFeaturesService,
            experimentalFeatures
          );
          const policyConfig = generator.generatePolicyPackagePolicy();
          policyConfig.inputs[0]!.config!.policy.value = {
            ...mockPolicy,
            global_manifest_version: date,
          };
          if (!message) {
            const updatedPolicyConfig = await callback(
              policyConfig,
              soClient,
              esClient,
              requestContextMock.convertContext(ctx),
              req
            );
            expect(updatedPolicyConfig.inputs[0]!.config!.policy.value).toEqual({
              ...mockPolicy,
              global_manifest_version: date,
            });
          } else {
            await expect(() =>
              callback(
                policyConfig,
                soClient,
                esClient,
                requestContextMock.convertContext(ctx),
                req
              )
            ).rejects.toThrow(message);
          }
        }
      );

      it('updates successfully when paid features are turned on', async () => {
        licenseEmitter.next(Enterprise); // Temporarily use Enterprise for this test
        const mockPolicy = policyFactory();
        mockPolicy.windows.popup.malware.message = 'paid feature';
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;
        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );
        expect(updatedPolicyConfig.inputs[0]!.config!.policy.value).toEqual(mockPolicy);
      });

      it('should turn off protections if endpointPolicyProtections productFeature is disabled', async () => {
        licenseEmitter.next(Enterprise); // Temporarily use Enterprise for this test
        productFeaturesService = createProductFeaturesServiceMock(
          ALL_PRODUCT_FEATURE_KEYS.filter((key) => key !== 'endpoint_policy_protections')
        );
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const updatedPolicy = await callback(
          generator.generatePolicyPackagePolicy(),
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(updatedPolicy.inputs?.[0]?.config?.policy.value).toMatchObject({
          linux: {
            behavior_protection: { mode: 'off' },
            malware: { mode: 'off' },
            memory_protection: { mode: 'off' },
          },
          mac: {
            behavior_protection: { mode: 'off' },
            malware: { mode: 'off' },
            memory_protection: { mode: 'off' },
          },
          windows: {
            antivirus_registration: { enabled: false },
            attack_surface_reduction: { credential_hardening: { enabled: false } },
            behavior_protection: { mode: 'off' },
            malware: { blocklist: false },
            memory_protection: { mode: 'off' },
            ransomware: { mode: 'off' },
          },
        });
      });
    });

    describe('Essentials tier', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const customNotificationError =
        'To customize the user notification, you must add Endpoint Protection Complete to your project.';

      let callback: ReturnType<typeof getPackagePolicyUpdateCallback>;

      const runUpdate = (policy: Parameters<typeof callback>[0]) =>
        callback(policy, soClient, esClient, requestContextMock.convertContext(ctx), req);

      // A policy as Fleet stores it on Essentials: the first save strips device control.
      const getStoredEssentialsPolicy = async () => {
        const stored = await runUpdate(generator.generatePolicyPackagePolicy());
        return structuredClone(stored) as Parameters<typeof callback>[0];
      };

      beforeEach(() => {
        licenseEmitter.next(Enterprise);
        callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          createProductFeaturesServiceMock(
            ALL_PRODUCT_FEATURE_KEYS.filter(
              (key) =>
                key !== ProductFeatureSecurityKey.endpointTrustedDevices &&
                key !== ProductFeatureSecurityKey.endpointCustomNotification
            )
          ),
          experimentalFeatures
        );
      });

      it('resolves an unmodified update of a stored policy and keeps device control stripped', async () => {
        const updated = await runUpdate(await getStoredEssentialsPolicy());

        const policyValue = updated.inputs[0]!.config!.policy.value;
        for (const os of ['windows', 'mac'] as const) {
          expect(policyValue[os]).not.toHaveProperty('device_control');
          expect(policyValue[os].popup).not.toHaveProperty('device_control');
        }
      });

      it('resolves an artifact-manifest-only update', async () => {
        const stored = await getStoredEssentialsPolicy();
        stored.inputs[0]!.config!.artifact_manifest = {
          value: { manifest_version: 'WzEsMV0=', schema_version: 'v1', artifacts: {} },
        };

        await expect(runUpdate(stored)).resolves.toBeDefined();
      });

      it('resolves an update with the per-key defaults the policy details UI fills in', async () => {
        const stored = await getStoredEssentialsPolicy();
        const policyValue = stored.inputs[0]!.config!.policy.value;
        for (const os of ['windows', 'mac', 'linux'] as const) {
          policyValue[os].popup.malware.message = DefaultPolicyNotificationMessage;
          policyValue[os].popup.memory_protection.message = DefaultPolicyRuleNotificationMessage;
          policyValue[os].popup.behavior_protection.message = DefaultPolicyRuleNotificationMessage;
        }

        await expect(runUpdate(stored)).resolves.toBeDefined();
      });

      it('resolves an update after the startup migration reset', async () => {
        const stored = await getStoredEssentialsPolicy();
        const policyValue = stored.inputs[0]!.config!.policy.value;
        stored.inputs[0]!.config!.policy.value = merge(
          {},
          policyValue,
          resetCustomNotifications(policyValue)
        );

        await expect(runUpdate(stored)).resolves.toBeDefined();
      });

      it('rejects a custom malware message with the 403 message', async () => {
        const stored = await getStoredEssentialsPolicy();
        stored.inputs[0]!.config!.policy.value.windows.popup.malware.message = 'foo';

        await expect(runUpdate(stored)).rejects.toThrow(customNotificationError);
      });
    });

    describe('when meta fields should be updated', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

      const infoResponse = {
        cluster_name: 'updated-name',
        cluster_uuid: 'updated-uuid',
        license_uuid: 'updated-uuid',
        name: 'name',
        tagline: 'tagline',
        version: {
          number: '1.2.3',
          lucene_version: '1.2.3',
          build_date: 'DateString',
          build_flavor: 'string',
          build_hash: 'string',
          build_snapshot: true,
          build_type: 'string',
          minimum_index_compatibility_version: '1.2.3',
          minimum_wire_compatibility_version: '1.2.3',
        },
      };

      esClient.info.mockResolvedValue(infoResponse);

      beforeEach(() => {
        licenseEmitter.next(Enterprise); // set license level to enterprise
      });

      it('updates successfully when meta fields differ from services', async () => {
        const mockPolicy = policyFactory();
        mockPolicy.meta.cloud = true; // cloud mock will return true
        mockPolicy.meta.license = 'enterprise'; // license is set to emit enterprise
        mockPolicy.meta.cluster_name = 'updated-name';
        mockPolicy.meta.cluster_uuid = 'updated-uuid';
        mockPolicy.meta.license_uuid = 'updated-uid';
        mockPolicy.meta.serverless = false;
        mockPolicy.meta.billable = false;
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();

        // values should be updated
        policyConfig.inputs[0]!.config!.policy.value.meta.cloud = false;
        policyConfig.inputs[0]!.config!.policy.value.meta.license = 'gold';
        policyConfig.inputs[0]!.config!.policy.value.meta.cluster_name = 'original-name';
        policyConfig.inputs[0]!.config!.policy.value.meta.cluster_uuid = 'original-uuid';
        policyConfig.inputs[0]!.config!.policy.value.meta.license_uuid = 'original-uid';
        policyConfig.inputs[0]!.config!.policy.value.meta.serverless = true;
        policyConfig.inputs[0]!.config!.policy.value.meta.billable = true;
        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );
        expect(updatedPolicyConfig.inputs[0]!.config!.policy.value).toEqual(mockPolicy);
      });

      it('meta fields stay the same where there is no difference', async () => {
        const mockPolicy = policyFactory();
        mockPolicy.meta.cloud = true; // cloud mock will return true
        mockPolicy.meta.license = 'enterprise'; // license is set to emit enterprise
        mockPolicy.meta.cluster_name = 'updated-name';
        mockPolicy.meta.cluster_uuid = 'updated-uuid';
        mockPolicy.meta.license_uuid = 'updated-uid';
        mockPolicy.meta.serverless = false;
        mockPolicy.meta.billable = false;
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        // values should be updated
        policyConfig.inputs[0]!.config!.policy.value.meta.cloud = true;
        policyConfig.inputs[0]!.config!.policy.value.meta.license = 'platinum';
        policyConfig.inputs[0]!.config!.policy.value.meta.cluster_name = 'updated-name';
        policyConfig.inputs[0]!.config!.policy.value.meta.cluster_uuid = 'updated-uuid';
        policyConfig.inputs[0]!.config!.policy.value.meta.license_uuid = 'updated-uid';
        policyConfig.inputs[0]!.config!.policy.value.meta.serverless = false;
        policyConfig.inputs[0]!.config!.policy.value.meta.billable = false;
        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );
        expect(updatedPolicyConfig.inputs[0]!.config!.policy.value).toEqual(mockPolicy);
      });
    });

    describe('when device control features are disabled', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

      beforeEach(() => {
        licenseEmitter.next(Enterprise);
      });

      it('should remove device control when endpointTrustedDevices product feature is disabled', async () => {
        productFeaturesService = createProductFeaturesServiceMock(
          ALL_PRODUCT_FEATURE_KEYS.filter(
            (key) => key !== ProductFeatureSecurityKey.endpointTrustedDevices
          )
        );

        const mockPolicy = policyFactory();
        // Add some device control settings to test removal
        if (!mockPolicy.windows.device_control) {
          mockPolicy.windows.device_control = { enabled: true, usb_storage: 'deny_all' };
        } else {
          mockPolicy.windows.device_control.enabled = true;
          mockPolicy.windows.device_control.usb_storage = 'deny_all';
        }

        const removeDeviceControlSpy = jest.spyOn(PolicyConfigHelpers, 'removeDeviceControl');

        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(removeDeviceControlSpy).toHaveBeenCalledWith(mockPolicy);
      });

      it('should remove device control when trustedDevices experimental feature is disabled', async () => {
        // @ts-expect-error
        experimentalFeatures.trustedDevices = false;

        const mockPolicy = policyFactory();
        // Add some device control settings to test removal
        if (!mockPolicy.windows.device_control) {
          mockPolicy.windows.device_control = { enabled: true, usb_storage: 'deny_all' };
        } else {
          mockPolicy.windows.device_control.enabled = true;
          mockPolicy.windows.device_control.usb_storage = 'deny_all';
        }

        const removeDeviceControlSpy = jest.spyOn(PolicyConfigHelpers, 'removeDeviceControl');

        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(removeDeviceControlSpy).toHaveBeenCalledWith(mockPolicy);
      });

      it('should not remove device control when both features are enabled', async () => {
        // Reset to enabled states
        // @ts-expect-error
        experimentalFeatures.trustedDevices = true;
        // @ts-expect-error
        productFeaturesService = createProductFeaturesServiceMock(ALL_PRODUCT_FEATURE_KEYS);

        const mockPolicy = policyFactory();
        if (!mockPolicy.windows.device_control) {
          mockPolicy.windows.device_control = { enabled: true, usb_storage: 'deny_all' };
        } else {
          mockPolicy.windows.device_control.enabled = true;
          mockPolicy.windows.device_control.usb_storage = 'deny_all';
        }

        const removeDeviceControlSpy = jest.spyOn(PolicyConfigHelpers, 'removeDeviceControl');

        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(removeDeviceControlSpy).not.toHaveBeenCalled();
      });
    });

    describe('when custom YARA signatures features are disabled', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const osList = ['windows', 'mac', 'linux'] as const;

      const setCustomYaraSignaturesOnPolicy = (policy: PolicyConfig, value: boolean) => {
        for (const os of osList) {
          policy[os].memory_protection.custom_yara_signatures = value;
        }
      };

      const expectCustomYaraSignaturesAbsent = (policy: PolicyConfig) => {
        for (const os of osList) {
          expect(policy[os].memory_protection).not.toHaveProperty('custom_yara_signatures');
        }
      };

      beforeEach(() => {
        licenseEmitter.next(Enterprise);
      });

      it('should omit custom YARA signatures when the product feature is disabled', async () => {
        productFeaturesService = createProductFeaturesServiceMock(
          ALL_PRODUCT_FEATURE_KEYS.filter(
            (key) => key !== ProductFeatureSecurityKey.endpointCustomYaraSignatures
          )
        );

        const mockPolicy = policyFactory();
        setCustomYaraSignaturesOnPolicy(mockPolicy, true);

        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expectCustomYaraSignaturesAbsent(updatedPolicyConfig.inputs[0]!.config!.policy.value);
      });

      it('should omit custom YARA signatures when the experimental flag is off', async () => {
        // @ts-expect-error write to readonly property for testing
        experimentalFeatures.customYaraSignaturesEnabled = false;

        const mockPolicy = policyFactory();
        setCustomYaraSignaturesOnPolicy(mockPolicy, true);

        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expectCustomYaraSignaturesAbsent(updatedPolicyConfig.inputs[0]!.config!.policy.value);
      });

      it('should preserve custom YARA signatures when both the product feature and experimental flag are enabled', async () => {
        const mockPolicy = policyFactory();
        mockPolicy.windows.memory_protection.custom_yara_signatures = false;
        mockPolicy.mac.memory_protection.custom_yara_signatures = true;
        mockPolicy.linux.memory_protection.custom_yara_signatures = false;

        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        const updatedPolicy = updatedPolicyConfig.inputs[0]!.config!.policy.value;
        expect(updatedPolicy.windows.memory_protection.custom_yara_signatures).toBe(false);
        expect(updatedPolicy.mac.memory_protection.custom_yara_signatures).toBe(true);
        expect(updatedPolicy.linux.memory_protection.custom_yara_signatures).toBe(false);
      });

      describe('when the license is below Enterprise so the callback throws', () => {
        beforeEach(() => {
          licenseEmitter.next(Platinum);
        });

        it('should strip custom YARA signatures from the shared inbound payload before throwing a license 403 when the experimental flag is off', async () => {
          experimentalFeatures = {
            ...experimentalFeatures,
            customYaraSignaturesEnabled: false,
          };

          const mockPolicy = policyFactory();
          setCustomYaraSignaturesOnPolicy(mockPolicy, true);

          const callback = getPackagePolicyUpdateCallback(
            endpointAppContextServiceMock,
            cloudService,
            productFeaturesService,
            experimentalFeatures
          );

          const policyConfig = generator.generatePolicyPackagePolicy();
          policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

          await expect(() =>
            callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
          ).rejects.toThrow(
            'Platinum license does not support this action. Please upgrade your license.'
          );

          expectCustomYaraSignaturesAbsent(policyConfig.inputs[0]!.config!.policy.value);
        });

        it('should strip custom YARA signatures from the shared inbound payload before throwing a license 403 when the product feature is disabled', async () => {
          productFeaturesService = createProductFeaturesServiceMock(
            ALL_PRODUCT_FEATURE_KEYS.filter(
              (key) => key !== ProductFeatureSecurityKey.endpointCustomYaraSignatures
            )
          );

          const mockPolicy = policyFactory();
          setCustomYaraSignaturesOnPolicy(mockPolicy, true);

          const callback = getPackagePolicyUpdateCallback(
            endpointAppContextServiceMock,
            cloudService,
            productFeaturesService,
            experimentalFeatures
          );

          const policyConfig = generator.generatePolicyPackagePolicy();
          policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

          await expect(() =>
            callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
          ).rejects.toThrow(
            'Platinum license does not support this action. Please upgrade your license.'
          );

          expectCustomYaraSignaturesAbsent(policyConfig.inputs[0]!.config!.policy.value);
        });
      });
    });

    describe('when registry credential hardening features are disabled', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

      const setRegistryCredentialHardeningOnPolicy = (policy: PolicyConfig, value: boolean) => {
        policy.windows.attack_surface_reduction.registry_credential_hardening = {
          enabled: value,
        };
      };

      const expectRegistryCredentialHardeningAbsent = (policy: PolicyConfig) => {
        expect(policy.windows.attack_surface_reduction).not.toHaveProperty(
          'registry_credential_hardening'
        );
      };

      beforeEach(() => {
        licenseEmitter.next(Enterprise);
      });

      it('should strip registry credential hardening when the product feature is disabled', async () => {
        // @ts-expect-error write to readonly property for testing
        experimentalFeatures.registryCredentialHardening = true;
        productFeaturesService = createProductFeaturesServiceMock(
          ALL_PRODUCT_FEATURE_KEYS.filter(
            (key) => key !== ProductFeatureSecurityKey.endpointRegistryCredentialHardening
          )
        );

        const mockPolicy = policyFactory();
        setRegistryCredentialHardeningOnPolicy(mockPolicy, true);

        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expectRegistryCredentialHardeningAbsent(
          updatedPolicyConfig.inputs[0]!.config!.policy.value
        );
      });

      it('should strip registry credential hardening when the experimental flag is off', async () => {
        // @ts-expect-error write to readonly property for testing
        experimentalFeatures.registryCredentialHardening = false;

        const mockPolicy = policyFactory();
        setRegistryCredentialHardeningOnPolicy(mockPolicy, true);

        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expectRegistryCredentialHardeningAbsent(
          updatedPolicyConfig.inputs[0]!.config!.policy.value
        );
      });

      it('should preserve registry credential hardening when both the product feature and experimental flag are enabled', async () => {
        // @ts-expect-error write to readonly property for testing
        experimentalFeatures.registryCredentialHardening = true;

        const mockPolicy = policyFactory();
        setRegistryCredentialHardeningOnPolicy(mockPolicy, true);

        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(
          updatedPolicyConfig.inputs[0]!.config!.policy.value.windows.attack_surface_reduction
            .registry_credential_hardening
        ).toEqual({ enabled: true });
      });
    });

    describe('Linux ransomware protection', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

      beforeEach(() => {
        licenseEmitter.next(Enterprise);
      });

      it('should strip linux.ransomware from the policy when linuxRansomwareProtection is off', async () => {
        experimentalFeatures = { ...experimentalFeatures, linuxRansomwareProtection: false };

        const mockPolicy = policyFactory();
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        const { linux } = updatedPolicyConfig.inputs[0]!.config!.policy.value;
        expect(linux).not.toHaveProperty('ransomware');
        expect(linux.popup).not.toHaveProperty('ransomware');
      });

      it('should keep linux.ransomware on the policy when linuxRansomwareProtection is on', async () => {
        const mockPolicy = policyFactory();
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(updatedPolicyConfig.inputs[0]!.config!.policy.value.linux.ransomware).toEqual(
          mockPolicy.linux.ransomware
        );
      });

      it('should reject an update with linux.ransomware prevent under a Gold license when the flag is on', async () => {
        licenseEmitter.next(Gold);

        // Otherwise Gold-compliant policy, so the rejection below is attributable to
        // `linux.ransomware` alone rather than to windows/mac ransomware support.
        const mockPolicy = policyFactoryWithoutPaidFeatures();
        mockPolicy.linux.ransomware = { mode: ProtectionModes.prevent, supported: true };
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = mockPolicy;

        await expect(() =>
          callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
        ).rejects.toThrow(
          'Gold license does not support this action. Please upgrade your license.'
        );
      });

      describe('when endpointCustomNotification product feature is disabled and linux.popup.ransomware has a custom message', () => {
        const buildPolicyConfig = () => {
          const mockPolicy = policyFactory();
          mockPolicy.linux.popup.ransomware = { message: 'Custom message', enabled: true };
          const policyConfig = generator.generatePolicyPackagePolicy();
          policyConfig.inputs[0]!.config!.policy.value = mockPolicy;
          return policyConfig;
        };

        beforeEach(() => {
          productFeaturesService = createProductFeaturesServiceMock(
            ALL_PRODUCT_FEATURE_KEYS.filter(
              (key) => key !== ProductFeatureSecurityKey.endpointCustomNotification
            )
          );
        });

        it('should strip linux ransomware before product-feature validation when the flag is off', async () => {
          experimentalFeatures = { ...experimentalFeatures, linuxRansomwareProtection: false };
          const callback = getPackagePolicyUpdateCallback(
            endpointAppContextServiceMock,
            cloudService,
            productFeaturesService,
            experimentalFeatures
          );

          const updatedPolicyConfig = await callback(
            buildPolicyConfig(),
            soClient,
            esClient,
            requestContextMock.convertContext(ctx),
            req
          );

          const { linux } = updatedPolicyConfig.inputs[0]!.config!.policy.value;
          expect(linux).not.toHaveProperty('ransomware');
          expect(linux.popup).not.toHaveProperty('ransomware');
        });

        it('should reject the custom linux ransomware message when the flag is on', async () => {
          experimentalFeatures = { ...experimentalFeatures, linuxRansomwareProtection: true };
          const callback = getPackagePolicyUpdateCallback(
            endpointAppContextServiceMock,
            cloudService,
            productFeaturesService,
            experimentalFeatures
          );

          const result = callback(
            buildPolicyConfig(),
            soClient,
            esClient,
            requestContextMock.convertContext(ctx),
            req
          );

          await expect(result).rejects.toMatchObject({ apiPassThrough: true, statusCode: 403 });
          await expect(result).rejects.toThrow('To customize the user notification');
        });
      });

      describe('with malformed linux payloads', () => {
        const runCallback = (policy: PolicyConfig) => {
          const callback = getPackagePolicyUpdateCallback(
            endpointAppContextServiceMock,
            cloudService,
            productFeaturesService,
            experimentalFeatures
          );
          const policyConfig = generator.generatePolicyPackagePolicy();
          policyConfig.inputs[0]!.config!.policy.value = policy;
          return callback(
            policyConfig,
            soClient,
            esClient,
            requestContextMock.convertContext(ctx),
            req
          );
        };
        const setFlag = (enabled: boolean) => {
          experimentalFeatures = { ...experimentalFeatures, linuxRansomwareProtection: enabled };
        };
        const deleteLinuxPopup = (policy: PolicyConfig) => {
          delete (policy.linux as Partial<PolicyConfig['linux']>).popup;
        };

        it('should reject with a license 403 under Gold when the flag is off and linux.popup is missing', async () => {
          setFlag(false);
          licenseEmitter.next(Gold);
          const mockPolicy = policyFactoryWithoutPaidFeatures(policyFactory());
          mockPolicy.windows.memory_protection = {
            ...mockPolicy.windows.memory_protection,
            mode: ProtectionModes.prevent,
            supported: true,
          };
          deleteLinuxPopup(mockPolicy);

          await expect(runCallback(mockPolicy)).rejects.toMatchObject({
            apiPassThrough: true,
            statusCode: 403,
          });
        });

        it('should reject with a license 403 under Platinum when the flag is on and linux.popup is missing', async () => {
          setFlag(true);
          licenseEmitter.next(Platinum);
          const mockPolicy = policyFactoryWithoutPaidEnterpriseFeatures();
          mockPolicy.windows.device_control = {
            enabled: true,
            usb_storage: DeviceControlAccessLevel.deny_all,
          };
          deleteLinuxPopup(mockPolicy);

          await expect(runCallback(mockPolicy)).rejects.toMatchObject({
            apiPassThrough: true,
            statusCode: 403,
          });
        });

        it('should reject with a license 403 under Platinum when the flag is on and linux.ransomware is null', async () => {
          setFlag(true);
          licenseEmitter.next(Platinum);
          const mockPolicy = policyFactoryWithoutPaidEnterpriseFeatures();
          mockPolicy.linux.ransomware = null as unknown as PolicyConfig['linux']['ransomware'];

          await expect(runCallback(mockPolicy)).rejects.toMatchObject({
            apiPassThrough: true,
            statusCode: 403,
          });
        });

        it('should strip a null linux.ransomware under Platinum when the flag is off', async () => {
          setFlag(false);
          licenseEmitter.next(Platinum);
          const mockPolicy = policyFactoryWithoutPaidEnterpriseFeatures();
          mockPolicy.linux.ransomware = null as unknown as PolicyConfig['linux']['ransomware'];

          const updatedPolicyConfig = await runCallback(mockPolicy);

          expect(updatedPolicyConfig.inputs[0]!.config!.policy.value.linux).not.toHaveProperty(
            'ransomware'
          );
        });

        it.each([
          ['on', true],
          ['off', false],
        ])(
          'should reject with a 400 under Gold when the flag is %s, behavior protection is Platinum-only and linux.popup is missing',
          async (_label, enabled) => {
            setFlag(enabled);
            licenseEmitter.next(Gold);
            const mockPolicy = policyFactoryWithoutPaidFeatures(policyFactory());
            mockPolicy.windows.behavior_protection = {
              ...mockPolicy.windows.behavior_protection,
              mode: ProtectionModes.prevent,
              supported: true,
            };
            deleteLinuxPopup(mockPolicy);

            await expect(runCallback(mockPolicy)).rejects.toMatchObject({
              apiPassThrough: true,
              statusCode: 400,
              message: expect.stringContaining('Invalid Elastic Defend policy configuration'),
            });
          }
        );

        it('should reject with a 400 under Gold when an otherwise compliant policy is missing linux.popup', async () => {
          setFlag(false);
          licenseEmitter.next(Gold);
          const mockPolicy = policyFactoryWithoutPaidFeatures(policyFactory());
          deleteLinuxPopup(mockPolicy);

          await expect(runCallback(mockPolicy)).rejects.toMatchObject({
            apiPassThrough: true,
            statusCode: 400,
            message: expect.stringContaining('Invalid Elastic Defend policy configuration'),
          });
        });
      });
    });

    describe('AI Data Collection', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

      const runUpdate = async () => {
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = policyFactory();

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        return updatedPolicyConfig.inputs[0]!.config!.policy.value;
      };

      beforeEach(() => {
        licenseEmitter.next(Enterprise);
      });

      it('should strip ai_data_collection from every OS when endpointAiDataCollection is off', async () => {
        experimentalFeatures = { ...experimentalFeatures, endpointAiDataCollection: false };

        const policy = await runUpdate();

        for (const os of ['windows', 'mac', 'linux'] as const) {
          expect(policy[os]).not.toHaveProperty('ai_data_collection');
        }
      });

      it('should keep ai_data_collection when endpointAiDataCollection is on', async () => {
        const policy = await runUpdate();

        for (const os of ['windows', 'mac', 'linux'] as const) {
          expect(policy[os].ai_data_collection).toEqual({ enabled: true });
        }
      });
    });

    describe('Export providers', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const provider = {
        id: 'azure-1',
        type: 'azure_blob',
        account_name: 'acct',
        container: 'dumps',
      } as const;
      // A plaintext key, not a `{ type: 'account_key', key_id }` reference; cast since the shape
      // is deliberately wrong for the "credentials must be a key reference" tests below
      const providerWithCredentials: ExportProvider = {
        ...provider,
        credentials: { account_key: 'key' } as unknown as ExportProvider['credentials'],
      };
      // `set()` with an array path writes a literal (dotted) key instead of expanding it
      const dottedKeyCases: Array<[string, string[], unknown]> = [
        [
          'windows.response_actions',
          ['windows.response_actions'],
          { export_providers: [provider] },
        ],
        [
          'response_actions.export_providers',
          ['mac', 'response_actions.export_providers'],
          [provider],
        ],
      ];

      const responseActionsConfigKey = {
        'policy.windows.response_actions': { value: { export_providers: [provider] } },
      };

      const runUpdateWithConfig = async (
        policy: PolicyConfig,
        otherConfig: PackagePolicyConfigRecord = {}
      ): Promise<PackagePolicyConfigRecord> => {
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        Object.assign(policyConfig.inputs[0]!.config!, otherConfig);
        policyConfig.inputs[0]!.config!.policy.value = policy;

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        return updatedPolicyConfig.inputs[0]!.config!;
      };

      const runUpdate = async (policy: PolicyConfig): Promise<PolicyConfig> =>
        (await runUpdateWithConfig(policy)).policy.value;

      beforeEach(() => {
        licenseEmitter.next(Enterprise);
        experimentalFeatures = { ...experimentalFeatures, responseActionsEndpointFileExport: true };
      });

      describe.each<[string, () => void]>([
        [
          'the feature flag is off',
          () => {
            experimentalFeatures = {
              ...experimentalFeatures,
              responseActionsEndpointFileExport: false,
            };
          },
        ],
        [
          'the endpointResponseActions product feature is disabled',
          () => {
            productFeaturesService = createProductFeaturesServiceMock(
              ALL_PRODUCT_FEATURE_KEYS.filter((key) => key !== 'endpoint_response_actions')
            );
          },
        ],
      ])('when %s', (_, setUp) => {
        beforeEach(() => {
          setUp();
        });

        it('should remove export providers from every OS and keep the rest of the policy', async () => {
          const policy = await runUpdate(setExportProviders(policyFactory(), [provider]));

          for (const os of ['windows', 'mac', 'linux'] as const) {
            expect(policy[os]).not.toHaveProperty('response_actions');
          }
          expect(policy.windows.malware).toEqual(policyFactory().windows.malware);
        });

        it('should remove invalid export providers without an error', async () => {
          const invalidProvider = { ...providerWithCredentials, id: 'not valid' };
          const policy = await runUpdate(setExportProviders(policyFactory(), [invalidProvider]));

          expect(policy.windows).not.toHaveProperty('response_actions');
        });

        it('should not apply the license check to removed export providers', async () => {
          licenseEmitter.next(Platinum);

          const policy = await runUpdate(
            setExportProviders(policyFactoryWithoutPaidEnterpriseFeatures(), [provider])
          );

          expect(policy.windows).not.toHaveProperty('response_actions');
        });

        it.each(dottedKeyCases)(
          'should remove the dotted key %s without an error',
          async (_key, path, value) => {
            const policy = await runUpdate(set(policyFactory(), path, value));

            expect(policy).not.toHaveProperty(path);
            expect(policy.windows.malware).toEqual(policyFactory().windows.malware);
          }
        );

        it('should remove an input config key that sets response_actions without an error', async () => {
          const config = await runUpdateWithConfig(policyFactory(), responseActionsConfigKey);

          expect(config).not.toHaveProperty(['policy.windows.response_actions']);
          expect(config.artifact_manifest).toBeDefined();
        });
      });

      it('should save valid export providers on every OS', async () => {
        const policy = await runUpdate(setExportProviders(policyFactory(), [provider]));

        for (const os of ['windows', 'mac', 'linux'] as const) {
          expect(policy[os].response_actions).toEqual({ export_providers: [provider] });
        }
      });

      it('should reject a plaintext key in credentials', async () => {
        const policy = setExportProviders(policyFactory(), [providerWithCredentials]);

        await expect(runUpdate(policy)).rejects.toMatchObject({
          statusCode: 400,
          apiPassThrough: true,
          message:
            `export_providers[0] "azure-1": credentials must be a key reference; set the key ` +
            `with PUT ${EXPORT_PROVIDER_KEY_ROUTE}`,
        });
      });

      it.each<[string, Record<string, unknown>]>([
        ['the nested form', { policy: { mac: { response_actions: {} } } }],
        [
          'a literal dotted key for the whole "policy.windows.response_actions" path',
          { 'policy.windows.response_actions': { export_providers: [provider] } },
        ],
        [
          'a literal dotted key for "windows.response_actions"',
          { policy: { 'windows.response_actions': { export_providers: [provider] } } },
        ],
      ])('should reject response_actions in overrides, %s', async (_, endpointInputOverride) => {
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = policyFactory();
        policyConfig.overrides = {
          inputs: { endpoint: endpointInputOverride },
        };

        await expect(
          callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
        ).rejects.toMatchObject({
          statusCode: 400,
          apiPassThrough: true,
          message: `Package policy overrides can't set response_actions`,
        });
      });

      it('should leave response_actions in overrides alone when the feature flag is off', async () => {
        experimentalFeatures = {
          ...experimentalFeatures,
          responseActionsEndpointFileExport: false,
        };
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value = policyFactory();
        const overrides = {
          inputs: { endpoint: { policy: { windows: { response_actions: {} } } } },
        };
        policyConfig.overrides = overrides;

        const updatedPolicyConfig = await callback(
          policyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(updatedPolicyConfig.overrides).toEqual(overrides);
      });

      describe('credentials key references', () => {
        const PACKAGE_POLICY_ID = 'export-provider-owner-policy';
        const NOW = Date.parse('2025-06-01T00:00:00.000Z');
        const providerWithKey = {
          ...provider,
          credentials: { type: 'account_key' as const, key_id: 'key-1' },
        };

        const buildMetadata = (
          overrides: Partial<ExportProviderKeyMetadata> = {}
        ): ExportProviderKeyMetadata => ({
          id: 'key-1',
          package_policy_id: PACKAGE_POLICY_ID,
          account_name: 'acct',
          container: 'dumps',
          created_at: new Date(NOW).toISOString(),
          ...overrides,
        });

        /**
         * Runs the update callback with `context`: a new request context by default, none when
         * `null` (an update Fleet makes on its own, e.g. a package upgrade)
         */
        const runUpdateWithId = async (
          policy: PolicyConfig,
          context: ReturnType<
            typeof requestContextMock.convertContext
          > | null = requestContextMock.convertContext(ctx)
        ): Promise<PolicyConfig> => {
          const callback = getPackagePolicyUpdateCallback(
            endpointAppContextServiceMock,
            cloudService,
            productFeaturesService,
            experimentalFeatures
          );
          const policyConfig = generator.generatePolicyPackagePolicy();
          policyConfig.id = PACKAGE_POLICY_ID;
          policyConfig.inputs[0]!.config!.policy.value = policy;

          const updated = await callback(
            policyConfig,
            soClient,
            esClient,
            context ?? undefined,
            context ? req : undefined
          );

          return updated.inputs[0]!.config!.policy.value;
        };

        /** The stored policy holds the providers without any key reference */
        const mockStoredPolicyWithoutReference = () => {
          (
            endpointAppContextServiceMock.getInternalFleetServices().packagePolicy.get as jest.Mock
          ).mockResolvedValue(createMockPolicyData());
        };

        it('rejects two providers that reference the same key_id', async () => {
          const policy = setExportProviders(policyFactory(), [
            { ...provider, credentials: { type: 'account_key' as const, key_id: 'shared-key' } },
            {
              ...provider,
              id: 'azure-2',
              credentials: { type: 'account_key' as const, key_id: 'shared-key' },
            },
          ]);

          await expect(runUpdateWithId(policy)).rejects.toMatchObject({
            statusCode: 400,
            apiPassThrough: true,
            message:
              'export_providers[0] "azure-1": credentials.key_id must be unique within the policy; ' +
              'export_providers[1] "azure-2": credentials.key_id must be unique within the policy',
          });
        });

        it('rejects too many providers before reading any key metadata', async () => {
          const policy = setExportProviders(
            policyFactory(),
            Array.from({ length: 11 }, (_, index) => ({
              ...provider,
              id: `azure-${index + 1}`,
              credentials: { type: 'account_key' as const, key_id: `key-${index + 1}` },
            }))
          );
          const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();

          await expect(runUpdateWithId(policy)).rejects.toMatchObject({
            statusCode: 400,
            apiPassThrough: true,
            message: 'response_actions.export_providers can have at most 10 providers',
          });
          expect(keyClient.getKeyMetadata).not.toHaveBeenCalled();
        });

        it.each([
          ['with a request context', true],
          ['without a request context', false],
        ])(
          'keeps a reference that is owned and already referenced by the stored policy, %s',
          async (_, withContext) => {
            const policy = setExportProviders(policyFactory(), [providerWithKey]);
            const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();

            (keyClient.getKeyMetadata as jest.Mock).mockResolvedValue(
              new Map([['key-1', buildMetadata()]])
            );
            (
              endpointAppContextServiceMock.getInternalFleetServices().packagePolicy
                .get as jest.Mock
            ).mockResolvedValue({ inputs: [{ config: { policy: { value: policy } } }] });

            const result = await runUpdateWithId(
              policy,
              withContext ? requestContextMock.convertContext(ctx) : null
            );

            for (const os of ['windows', 'mac', 'linux'] as const) {
              expect(result[os].response_actions?.export_providers?.[0]).toEqual(providerWithKey);
            }
          }
        );

        it('keeps an owned reference not yet in the stored policy when the key route marked it on the same request context', async () => {
          const policy = setExportProviders(policyFactory(), [providerWithKey]);
          const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();
          const context = requestContextMock.convertContext(ctx);

          (keyClient.getKeyMetadata as jest.Mock).mockResolvedValue(
            new Map([['key-1', buildMetadata()]])
          );
          mockStoredPolicyWithoutReference();
          keyClient.markKeyBeingSaved(context, 'key-1');

          const result = await runUpdateWithId(policy, context);

          for (const os of ['windows', 'mac', 'linux'] as const) {
            expect(result[os].response_actions?.export_providers?.[0]).toEqual(providerWithKey);
          }
          expect(keyClient.isKeyBeingSaved).toHaveBeenCalledWith(context, 'key-1');
        });

        it('drops an owned reference not yet in the stored policy when the key route marked it on another request context', async () => {
          const policy = setExportProviders(policyFactory(), [providerWithKey]);
          const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();

          (keyClient.getKeyMetadata as jest.Mock).mockResolvedValue(
            new Map([['key-1', buildMetadata()]])
          );
          mockStoredPolicyWithoutReference();
          keyClient.markKeyBeingSaved(requestContextMock.convertContext(ctx), 'key-1');

          const result = await runUpdateWithId(policy, requestContextMock.convertContext(ctx));

          for (const os of ['windows', 'mac', 'linux'] as const) {
            expect(result[os].response_actions!.export_providers![0]).toEqual(provider);
          }
        });

        it('drops an owned reference not yet in the stored policy when there is no request context', async () => {
          const policy = setExportProviders(policyFactory(), [providerWithKey]);
          const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();

          (keyClient.getKeyMetadata as jest.Mock).mockResolvedValue(
            new Map([['key-1', buildMetadata()]])
          );
          mockStoredPolicyWithoutReference();

          const result = await runUpdateWithId(policy, null);

          for (const os of ['windows', 'mac', 'linux'] as const) {
            expect(result[os].response_actions!.export_providers![0]).toEqual(provider);
          }
          expect(keyClient.isKeyBeingSaved).not.toHaveBeenCalled();
        });

        it('drops a reference owned by another package policy, on every OS', async () => {
          const policy = setExportProviders(policyFactory(), [providerWithKey]);
          const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();

          (keyClient.getKeyMetadata as jest.Mock).mockResolvedValue(
            new Map([['key-1', buildMetadata({ package_policy_id: 'another-package-policy' })]])
          );
          (
            endpointAppContextServiceMock.getInternalFleetServices().packagePolicy.get as jest.Mock
          ).mockResolvedValue({ inputs: [{ config: { policy: { value: policy } } }] });

          const result = await runUpdateWithId(policy);

          for (const os of ['windows', 'mac', 'linux'] as const) {
            const [resultProvider] = result[os].response_actions!.export_providers!;
            expect(resultProvider).not.toHaveProperty('credentials');
            expect(resultProvider).toEqual(provider);
          }
        });

        it('drops a reference whose key object was saved for another storage account, on every OS', async () => {
          const policy = setExportProviders(policyFactory(), [providerWithKey]);
          const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();

          (keyClient.getKeyMetadata as jest.Mock).mockResolvedValue(
            new Map([['key-1', buildMetadata({ account_name: 'previous-account' })]])
          );
          (
            endpointAppContextServiceMock.getInternalFleetServices().packagePolicy.get as jest.Mock
          ).mockResolvedValue({ inputs: [{ config: { policy: { value: policy } } }] });

          const result = await runUpdateWithId(policy);

          for (const os of ['windows', 'mac', 'linux'] as const) {
            expect(result[os].response_actions!.export_providers![0]).toEqual(provider);
          }
        });

        it('drops a reference whose key object no longer exists', async () => {
          const policy = setExportProviders(policyFactory(), [providerWithKey]);
          const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();

          (keyClient.getKeyMetadata as jest.Mock).mockResolvedValue(new Map());

          const result = await runUpdateWithId(policy);

          expect(result.windows.response_actions!.export_providers![0]).not.toHaveProperty(
            'credentials'
          );
        });

        it('drops a just-created, owned reference not yet in the stored policy that the key route did not mark', async () => {
          const policy = setExportProviders(policyFactory(), [providerWithKey]);
          const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();

          (keyClient.getKeyMetadata as jest.Mock).mockResolvedValue(
            new Map([['key-1', buildMetadata({ created_at: new Date(NOW - 1000).toISOString() })]])
          );
          mockStoredPolicyWithoutReference();

          const result = await runUpdateWithId(policy);

          for (const os of ['windows', 'mac', 'linux'] as const) {
            expect(result[os].response_actions!.export_providers![0]).not.toHaveProperty(
              'credentials'
            );
          }
        });

        it('does not read key metadata when no provider references a key', async () => {
          const policy = setExportProviders(policyFactory(), [provider]);
          const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();
          const packagePolicyGet = endpointAppContextServiceMock.getInternalFleetServices()
            .packagePolicy.get as jest.Mock;
          packagePolicyGet.mockClear();

          await runUpdateWithId(policy);

          expect(keyClient.getKeyMetadata).not.toHaveBeenCalled();
          // Only the existing `notifyProtectionFeatureUsage` read happens; the key-reference
          // check itself never reads anything when there is nothing to check.
          expect(packagePolicyGet).toHaveBeenCalledTimes(1);
        });

        it('wraps a metadata read failure in a 500 EndpointIntegrationFleetError', async () => {
          const policy = setExportProviders(policyFactory(), [providerWithKey]);
          const keyClient = endpointAppContextServiceMock.getExportProviderKeyClient();

          (keyClient.getKeyMetadata as jest.Mock).mockRejectedValue(
            new Error('saved objects are unavailable')
          );

          await expect(runUpdateWithId(policy)).rejects.toMatchObject({
            statusCode: 500,
            apiPassThrough: true,
            message: 'Unable to check the export provider key references; try again',
          });
        });
      });

      it('should reject export providers that differ between OSes', async () => {
        const policy = setExportProviders(policyFactory(), [provider]);
        policy.mac.response_actions = { export_providers: [] };

        await expect(runUpdate(policy)).rejects.toMatchObject({
          statusCode: 400,
          message: 'response_actions.export_providers must be the same for windows, mac and linux',
        });
      });

      it('should reject export providers below an Enterprise license', async () => {
        licenseEmitter.next(Platinum);

        await expect(
          runUpdate(setExportProviders(policyFactoryWithoutPaidEnterpriseFeatures(), [provider]))
        ).rejects.toMatchObject({
          statusCode: 403,
          message: 'Platinum license does not support this action. Please upgrade your license.',
        });
      });

      it.each(dottedKeyCases)('should reject the dotted key %s', async (key, path, value) => {
        await expect(runUpdate(set(policyFactory(), path, value))).rejects.toMatchObject({
          statusCode: 400,
          apiPassThrough: true,
          message: `response_actions can't be set with a dotted key ("${key}")`,
        });
      });

      it('should reject an input config key that sets response_actions', async () => {
        await expect(
          runUpdateWithConfig(policyFactory(), responseActionsConfigKey)
        ).rejects.toMatchObject({
          statusCode: 400,
          apiPassThrough: true,
          message:
            'response_actions can\'t be set through the input config key "policy.windows.response_actions"',
        });
      });
    });

    describe('when `antivirus_registration.mode` is changed', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      let callback: PutPackagePolicyUpdateCallback;
      let inputPolicyConfig: PolicyData;
      let inputWindowsConfig: PolicyConfig['windows'];

      const antivirusRegistrationIn = (config: UpdatePackagePolicy) =>
        config.inputs[0].config!.policy.value.windows.antivirus_registration.enabled;

      beforeEach(() => {
        licenseEmitter.next(Enterprise);

        callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );

        inputPolicyConfig = generator.generatePolicyPackagePolicy();
        inputWindowsConfig = inputPolicyConfig.inputs[0].config!.policy.value.windows;
      });

      it('should enable antivirus registration if mode is enabled', async () => {
        inputWindowsConfig.antivirus_registration.mode = AntivirusRegistrationModes.enabled;
        inputWindowsConfig.antivirus_registration.enabled = false;

        const updatedPolicyConfig = await callback(
          inputPolicyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(antivirusRegistrationIn(updatedPolicyConfig)).toBe(true);
      });

      it('should disable antivirus registration if mode is disabled', async () => {
        inputWindowsConfig.antivirus_registration.mode = AntivirusRegistrationModes.disabled;
        inputWindowsConfig.antivirus_registration.enabled = true;

        const updatedPolicyConfig = await callback(
          inputPolicyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(antivirusRegistrationIn(updatedPolicyConfig)).toBe(false);
      });

      it('should enable antivirus registration if mode is sync and malware is prevent', async () => {
        inputWindowsConfig.antivirus_registration.mode = AntivirusRegistrationModes.sync;
        inputWindowsConfig.antivirus_registration.enabled = false;
        inputWindowsConfig.malware.mode = ProtectionModes.prevent;

        const updatedPolicyConfig = await callback(
          inputPolicyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(antivirusRegistrationIn(updatedPolicyConfig)).toBe(true);
      });

      it('should disable antivirus registration if mode is sync and malware is detect', async () => {
        inputWindowsConfig.antivirus_registration.mode = AntivirusRegistrationModes.sync;
        inputWindowsConfig.antivirus_registration.enabled = true;
        inputWindowsConfig.malware.mode = ProtectionModes.detect;

        const updatedPolicyConfig = await callback(
          inputPolicyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(antivirusRegistrationIn(updatedPolicyConfig)).toBe(false);
      });

      it('should disable antivirus registration if mode is an unexpected value', async () => {
        inputWindowsConfig.antivirus_registration.mode = 'cheese' as AntivirusRegistrationModes;
        inputWindowsConfig.antivirus_registration.enabled = true;

        const updatedPolicyConfig = await callback(
          inputPolicyConfig,
          soClient,
          esClient,
          requestContextMock.convertContext(ctx),
          req
        );

        expect(antivirusRegistrationIn(updatedPolicyConfig)).toBe(false);
      });
    });

    it('should throw an error if the policy is invalid', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      licenseEmitter.next(Enterprise);

      const callback = getPackagePolicyUpdateCallback(
        endpointAppContextServiceMock,
        cloudService,
        productFeaturesService,
        experimentalFeatures
      );
      const policyConfig = generator.generatePolicyPackagePolicy();

      // @ts-expect-error TS2790: The operand of a delete operator must be optional
      delete policyConfig.inputs[0]!.config!.policy;
      // @ts-expect-error TS2790: The operand of a delete operator must be optional
      delete policyConfig.inputs[0]!.config!.artifact_manifest;

      await expect(() =>
        callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
      ).rejects.toThrow(
        "Invalid Elastic Defend security policy. 'inputs[0].config.policy.value' and 'inputs[0].config.artifact_manifest.value' are required."
      );
    });

    it('should correctly set meta.billable', async () => {
      const isBillablePolicySpy = jest.spyOn(PolicyConfigHelpers, 'isBillablePolicy');

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      licenseEmitter.next(Enterprise);

      const callback = getPackagePolicyUpdateCallback(
        endpointAppContextServiceMock,
        cloudService,
        productFeaturesService,
        experimentalFeatures
      );
      const policyConfig = generator.generatePolicyPackagePolicy();

      isBillablePolicySpy.mockReturnValue(false);
      let updatedPolicyConfig = await callback(
        policyConfig,
        soClient,
        esClient,
        requestContextMock.convertContext(ctx),
        req
      );
      expect(isBillablePolicySpy).toHaveBeenCalled();
      expect(updatedPolicyConfig.inputs[0]!.config!.policy.value.meta.billable).toEqual(false);

      isBillablePolicySpy.mockReset();
      isBillablePolicySpy.mockReturnValue(true);
      updatedPolicyConfig = await callback(
        policyConfig,
        soClient,
        esClient,
        requestContextMock.convertContext(ctx),
        req
      );
      expect(isBillablePolicySpy).toHaveBeenCalled();
      expect(updatedPolicyConfig.inputs[0]!.config!.policy.value.meta.billable).toEqual(true);

      isBillablePolicySpy.mockRestore();
    });

    describe('device control notification validation', () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

      beforeEach(() => {
        licenseEmitter.next(Enterprise);
      });

      it.each<['windows' | 'mac', 'audit' | 'read_only', string]>([
        ['windows', 'audit', 'Windows'],
        ['mac', 'read_only', 'Mac'],
      ])(
        'should throw error when %s notifications are enabled and access level is %s',
        async (os, accessLevel, osLabel) => {
          const callback = getPackagePolicyUpdateCallback(
            endpointAppContextServiceMock,
            cloudService,
            productFeaturesService,
            experimentalFeatures
          );
          const policyConfig = generator.generatePolicyPackagePolicy();
          policyConfig.inputs[0]!.config!.policy.value[os].device_control = {
            enabled: true,
            usb_storage: accessLevel,
          };
          policyConfig.inputs[0]!.config!.policy.value[os].popup.device_control = {
            enabled: true,
            message: 'Test message',
          };

          await expect(() =>
            callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
          ).rejects.toThrow(
            new RegExp(
              `Device Control user notifications are only supported when USB storage access level is set to deny_all\\. Current ${osLabel} access level is "${accessLevel}"\\.`
            )
          );
        }
      );

      it('should NOT throw when notifications are enabled and access level is deny_all', async () => {
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value.windows.device_control = {
          enabled: true,
          usb_storage: 'deny_all',
        };
        policyConfig.inputs[0]!.config!.policy.value.windows.popup.device_control = {
          enabled: true,
          message: 'Test message',
        };
        policyConfig.inputs[0]!.config!.policy.value.mac.device_control = {
          enabled: true,
          usb_storage: 'deny_all',
        };
        policyConfig.inputs[0]!.config!.policy.value.mac.popup.device_control = {
          enabled: true,
          message: 'Test message',
        };

        await expect(
          callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
        ).resolves.not.toThrow();
      });

      it('should NOT throw when notifications are disabled regardless of access level', async () => {
        const callback = getPackagePolicyUpdateCallback(
          endpointAppContextServiceMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        );
        const policyConfig = generator.generatePolicyPackagePolicy();
        policyConfig.inputs[0]!.config!.policy.value.windows.device_control = {
          enabled: true,
          usb_storage: 'audit',
        };
        policyConfig.inputs[0]!.config!.policy.value.windows.popup.device_control = {
          enabled: false,
          message: 'Test message',
        };

        await expect(
          callback(policyConfig, soClient, esClient, requestContextMock.convertContext(ctx), req)
        ).resolves.not.toThrow();
      });
    });
  });

  describe('package policy delete callback', () => {
    let endpointServicesMock: ReturnType<typeof createMockEndpointAppContextService>;
    let removedPolicies: PostDeletePackagePoliciesResponse;
    let policyId: string;
    let fakeArtifact: ExceptionListSchema;

    const invokeDeleteCallback = async (request?: KibanaRequest): Promise<void> => {
      const callback = getPackagePolicyDeleteCallback(endpointServicesMock);
      await callback(
        removedPolicies,
        endpointServicesMock.savedObjects.createInternalScopedSoClient(),
        endpointServicesMock.getInternalEsClient(),
        undefined,
        request
      );
    };

    beforeEach(() => {
      endpointServicesMock = createMockEndpointAppContextService();
      endpointServicesMock.getExceptionListsClient.mockReturnValue(exceptionListClient);
      removedPolicies = deletePackagePolicyMock();
      policyId = removedPolicies[0].id;
      fakeArtifact = {
        ...getExceptionListSchemaMock(),
        tags: [`policy:${policyId}`],
      };

      exceptionListClient.findExceptionListsItem = jest
        .fn()
        .mockResolvedValueOnce({ data: [fakeArtifact], total: 1 });
      exceptionListClient.updateExceptionListItem = jest
        .fn()
        .mockResolvedValueOnce({ ...fakeArtifact, tags: [] });
    });

    it('removes policy from artifact', async () => {
      const soClientMock = endpointServicesMock.savedObjects.createInternalScopedSoClient();

      (soClientMock.find as jest.Mock).mockResolvedValueOnce({
        total: 1,
        saved_objects: [
          {
            id: 'id',
            type: 'type',
            references: [
              {
                id: 'id_package_policy',
                name: 'package_policy',
                type: 'ingest-package-policies',
              },
            ],
            attributes: { note: 'note' },
            score: 1,
          },
        ],
        page: 1,
        per_page: 10,
      });

      await invokeDeleteCallback();

      expect(exceptionListClient.findExceptionListsItem).toHaveBeenCalledWith({
        listId: ALL_ENDPOINT_ARTIFACT_LIST_IDS,
        filter: ALL_ENDPOINT_ARTIFACT_LIST_IDS.map(
          () => `exception-list-agnostic.attributes.tags:"policy:${policyId}"`
        ),
        namespaceType: ALL_ENDPOINT_ARTIFACT_LIST_IDS.map(() => 'agnostic'),
        page: 1,
        perPage: 50,
        sortField: undefined,
        sortOrder: undefined,
      });

      expect(exceptionListClient.updateExceptionListItem).toHaveBeenCalledWith({
        ...fakeArtifact,
        namespaceType: fakeArtifact.namespace_type,
        osTypes: fakeArtifact.os_types,
        tags: [],
      });

      expect(
        endpointServicesMock.savedObjects.createInternalScopedSoClient().delete
      ).toHaveBeenCalledWith('policy-settings-protection-updates-note', 'id', { force: true });
    });

    it('searches for notes across all spaces and both package policy reference types', async () => {
      const soClientMock = endpointServicesMock.savedObjects.createInternalScopedSoClient();

      (soClientMock.find as jest.Mock).mockResolvedValueOnce({
        total: 0,
        saved_objects: [],
        page: 1,
        per_page: 10,
      });

      await invokeDeleteCallback();

      expect(soClientMock.find).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'policy-settings-protection-updates-note',
          hasReference: [
            { type: PACKAGE_POLICY_SAVED_OBJECT_TYPE, id: policyId },
            { type: LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE, id: policyId },
          ],
          hasReferenceOperator: 'OR',
          namespaces: ['*'],
        })
      );
    });

    it('deletes a legacy note using a client scoped to the note namespace', async () => {
      const soClientMock = endpointServicesMock.savedObjects.createInternalScopedSoClient();

      (soClientMock.find as jest.Mock).mockResolvedValueOnce({
        total: 1,
        saved_objects: [
          {
            id: 'legacy-note-id',
            type: 'type',
            namespaces: ['legacy-space'],
            references: [
              {
                id: 'id_package_policy',
                name: 'package_policy',
                type: LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
              },
            ],
            attributes: { note: 'legacy note' },
            score: 1,
          },
        ],
        page: 1,
        per_page: 10,
      });

      await invokeDeleteCallback();

      expect(endpointServicesMock.savedObjects.createInternalScopedSoClient).toHaveBeenCalledWith({
        spaceId: 'legacy-space',
        readonly: false,
      });
      expect(soClientMock.delete).toHaveBeenCalledWith(
        'policy-settings-protection-updates-note',
        'legacy-note-id',
        { force: true }
      );
    });

    describe('and with space awareness feature enabled', () => {
      beforeEach(() => {
        (
          endpointServicesMock.getInternalFleetServices().isEndpointPackageInstalled as jest.Mock
        ).mockResolvedValue(true);

        const packagePolicyGenerator = new FleetPackagePolicyGenerator('seed');
        const packageNames = Object.values(RESPONSE_ACTIONS_SUPPORTED_INTEGRATION_TYPES).flat();

        removedPolicies = packageNames
          .concat('some-other-package-name')
          .map((packageName, index) => {
            return {
              ...pick(
                packagePolicyGenerator.generate({
                  id: `policy-${index}`,
                  package: { name: packageName, title: packageName, version: '9.1.0' },
                }),
                ['id', 'name', 'package']
              ),
              success: true,
            };
          });
      });

      it('should check only policies whose package.name matches a package that supports response actions', async () => {
        await invokeDeleteCallback();

        expect(endpointServicesMock.getInternalEsClient().updateByQuery).toHaveBeenCalledWith(
          expect.objectContaining({
            query: {
              bool: {
                filter: {
                  terms: {
                    'agent.policy.integrationPolicyId': removedPolicies
                      .filter((policy) => policy.package!.name !== 'some-other-package-name')
                      .map((policy) => policy.id),
                  },
                },
              },
            },
          })
        );
      });

      it('should only process policies that were successfully deleted', async () => {
        let endpointPolicyId = '';
        removedPolicies.forEach((policy) => {
          if (policy.package?.name !== 'endpoint') {
            policy.success = false;
          } else {
            endpointPolicyId = policy.id;
          }
        });

        await invokeDeleteCallback();

        expect(endpointServicesMock.getInternalEsClient().updateByQuery).toHaveBeenCalledWith(
          expect.objectContaining({
            query: {
              bool: {
                filter: {
                  terms: {
                    'agent.policy.integrationPolicyId': [endpointPolicyId],
                  },
                },
              },
            },
          })
        );
      });

      it('should call updateByQuery() with expected arguments', async () => {
        await invokeDeleteCallback();

        expect(endpointServicesMock.getInternalEsClient().updateByQuery).toHaveBeenCalledWith({
          conflicts: 'proceed',
          ignore_unavailable: true,
          index: ENDPOINT_ACTIONS_INDEX,
          query: {
            bool: {
              filter: {
                terms: {
                  'agent.policy.integrationPolicyId': removedPolicies
                    .filter((policy) => policy.package!.name !== 'some-other-package-name')
                    .map((policy) => policy.id),
                },
              },
            },
          },
          refresh: false,
          script: {
            lang: 'painless',
            source: `
if (ctx._source.containsKey('tags')) {
  ctx._source.tags.add('INTEGRATION-POLICY-DELETED');
} else {
  ctx._source.tags = ['INTEGRATION-POLICY-DELETED'];
}
`,
          },
        });
      });
    });

    describe('export provider key cleanup', () => {
      const endpointPackage = { name: 'endpoint', title: '', version: '1' };

      it('deletes export provider keys only for successfully deleted Endpoint policies', async () => {
        removedPolicies = [
          { id: 'endpoint-policy-1', success: true, package: endpointPackage },
          { id: 'endpoint-policy-2', success: false, package: endpointPackage },
          {
            id: 'other-policy-1',
            success: true,
            package: { name: 'other', title: '', version: '1' },
          },
        ];

        await invokeDeleteCallback();

        expect(
          endpointServicesMock.getExportProviderKeyClient().deleteKeysForPackagePolicies
        ).toHaveBeenCalledWith(['endpoint-policy-1'], { auditLogger: undefined });
      });

      it("audits the key deletes for the request's user", async () => {
        const security = securityServiceMock.createStart();
        endpointServicesMock.security = security;
        removedPolicies = [{ id: 'endpoint-policy-1', success: true, package: endpointPackage }];

        await invokeDeleteCallback(req);

        expect(security.audit.asScoped).toHaveBeenCalledWith(req);
        expect(
          endpointServicesMock.getExportProviderKeyClient().deleteKeysForPackagePolicies
        ).toHaveBeenCalledWith(['endpoint-policy-1'], {
          auditLogger: security.audit.asScoped(req),
        });
      });

      it('does not call deleteKeysForPackagePolicies when no Endpoint policy was deleted successfully', async () => {
        removedPolicies = [{ id: 'endpoint-policy-1', success: false, package: endpointPackage }];

        await invokeDeleteCallback();

        expect(
          endpointServicesMock.getExportProviderKeyClient().deleteKeysForPackagePolicies
        ).not.toHaveBeenCalled();
      });

      it('does not fail the callback when deleteKeysForPackagePolicies rejects', async () => {
        (
          endpointServicesMock.getExportProviderKeyClient()
            .deleteKeysForPackagePolicies as jest.Mock
        ).mockRejectedValue(new Error('saved objects are unavailable'));

        await expect(invokeDeleteCallback()).resolves.toBeUndefined();

        expect(
          endpointServicesMock.createLogger('endpointPolicyDeleteCallback').warn
        ).toHaveBeenCalled();
      });
    });
  });

  describe('remote search state refresh', () => {
    let endpointServicesMock: ReturnType<typeof createMockEndpointAppContextService>;
    let endpointPolicy: PackagePolicy;
    let nonEndpointPolicy: PackagePolicy;

    const expectRefreshed = ({ checkRequested = true }: { checkRequested?: boolean } = {}) => {
      expect(endpointServicesMock.resetCcsCache).toHaveBeenCalledTimes(1);
      expect(endpointServicesMock.requestMetadataTransformsCheck).toHaveBeenCalledTimes(
        checkRequested ? 1 : 0
      );
    };

    const expectNotRefreshed = () => {
      expect(endpointServicesMock.resetCcsCache).not.toHaveBeenCalled();
      expect(endpointServicesMock.requestMetadataTransformsCheck).not.toHaveBeenCalled();
    };

    beforeEach(() => {
      endpointServicesMock = createMockEndpointAppContextService();
      endpointServicesMock.getExceptionListsClient.mockReturnValue(exceptionListClient);
      endpointPolicy = generator.generatePolicyPackagePolicy() as PackagePolicy;
      nonEndpointPolicy = {
        ...endpointPolicy,
        package: { name: 'system', title: 'System', version: '1.0.0' },
      };
    });

    describe('package policy post create', () => {
      it('resets the CCS cache and requests a metadata transforms check for endpoint policies', async () => {
        await getPackagePolicyPostCreateCallback(endpointServicesMock)(
          endpointPolicy,
          savedObjectsClientMock.create(),
          endpointServicesMock.getInternalEsClient()
        );

        expectRefreshed();
      });

      it('does nothing for non-endpoint policies', async () => {
        await getPackagePolicyPostCreateCallback(endpointServicesMock)(
          nonEndpointPolicy,
          savedObjectsClientMock.create(),
          endpointServicesMock.getInternalEsClient()
        );

        expectNotRefreshed();
      });
    });

    describe('package policy update', () => {
      const invokeUpdate = async (update: Partial<PackagePolicy>) => {
        await getPackagePolicyUpdateCallback(
          endpointServicesMock,
          cloudService,
          productFeaturesService,
          experimentalFeatures
        )(
          { ...endpointPolicy, ...update },
          savedObjectsClientMock.create(),
          elasticsearchServiceMock.createClusterClient().asInternalUser,
          requestContextMock.convertContext(ctx),
          req
        );
      };

      beforeEach(() => {
        licenseEmitter.next(Enterprise);
        endpointServicesMock.getLicenseService.mockReturnValue(licenseService);
        endpointPolicy.inputs[0].config!.policy.value = policyFactory();
        (
          endpointServicesMock.getInternalFleetServices().packagePolicy.get as jest.Mock
        ).mockResolvedValue(endpointPolicy);
      });

      // Fleet saves the update after this callback, so the check is only recorded here
      const expectCheckRecorded = () => {
        expect(endpointServicesMock.addPendingMetadataTransformsCheck).toHaveBeenCalledTimes(1);
        expect(endpointServicesMock.addPendingMetadataTransformsCheck).toHaveBeenCalledWith(
          endpointPolicy.id,
          expect.any(String)
        );
        expect(endpointServicesMock.requestMetadataTransformsCheck).not.toHaveBeenCalled();
      };

      const invokePostUpdate = async (savedPolicy: PackagePolicy) => {
        await getPackagePolicyPostUpdateCallback(endpointServicesMock)(
          savedPolicy,
          savedObjectsClientMock.create(),
          endpointServicesMock.getInternalEsClient()
        );
      };

      it('requests the recorded check only for the save that has the recorded destination', async () => {
        await invokeUpdate({ output_id: 'remote-es-output' });
        const [[, recordedDestination]] = jest.mocked(
          endpointServicesMock.addPendingMetadataTransformsCheck
        ).mock.calls;

        // an unrelated update of the same policy saved first keeps the current output
        await invokePostUpdate(endpointPolicy);
        await invokePostUpdate({ ...endpointPolicy, output_id: 'remote-es-output' });

        const requestPending = jest.mocked(
          endpointServicesMock.requestPendingMetadataTransformsCheck
        );
        expect(requestPending).toHaveBeenCalledTimes(2);
        expect(requestPending.mock.calls[0][1]).not.toEqual(recordedDestination);
        expect(requestPending).toHaveBeenLastCalledWith(endpointPolicy.id, recordedDestination);
      });

      it('does not record a metadata transforms check when only the order of the agent policies changes', async () => {
        const policyIds = [...endpointPolicy.policy_ids, 'other-agent-policy'];
        (
          endpointServicesMock.getInternalFleetServices().packagePolicy.get as jest.Mock
        ).mockResolvedValue({ ...endpointPolicy, policy_ids: policyIds });

        await invokeUpdate({ policy_ids: [...policyIds].reverse() });

        expect(endpointServicesMock.addPendingMetadataTransformsCheck).not.toHaveBeenCalled();
      });

      it('records a metadata transforms check when the output changes', async () => {
        await invokeUpdate({ output_id: 'remote-es-output' });

        expectCheckRecorded();
      });

      it('records a metadata transforms check when the output is reset to the agent policy one', async () => {
        (
          endpointServicesMock.getInternalFleetServices().packagePolicy.get as jest.Mock
        ).mockResolvedValue({ ...endpointPolicy, output_id: 'remote-es-output' });

        // the Fleet UI sends `null` to inherit the agent policy output
        await invokeUpdate({ output_id: null });

        expectCheckRecorded();
      });

      it('records a metadata transforms check when the agent policies change', async () => {
        await invokeUpdate({ policy_ids: [...endpointPolicy.policy_ids, 'other-agent-policy'] });

        expectCheckRecorded();
      });

      it('does not record a metadata transforms check when the output and agent policies are unchanged', async () => {
        await invokeUpdate({});

        expect(endpointServicesMock.addPendingMetadataTransformsCheck).not.toHaveBeenCalled();
        expect(endpointServicesMock.requestMetadataTransformsCheck).not.toHaveBeenCalled();
      });
    });

    describe('package policy post update', () => {
      it('resets the CCS cache and requests the check recorded for the saved endpoint policy', async () => {
        await getPackagePolicyPostUpdateCallback(endpointServicesMock)(
          endpointPolicy,
          savedObjectsClientMock.create(),
          endpointServicesMock.getInternalEsClient()
        );

        expectRefreshed({ checkRequested: false });
        expect(endpointServicesMock.requestPendingMetadataTransformsCheck).toHaveBeenCalledWith(
          endpointPolicy.id,
          expect.any(String)
        );
      });

      it('does nothing for non-endpoint policies', async () => {
        await getPackagePolicyPostUpdateCallback(endpointServicesMock)(
          nonEndpointPolicy,
          savedObjectsClientMock.create(),
          endpointServicesMock.getInternalEsClient()
        );

        expectNotRefreshed();
        expect(endpointServicesMock.requestPendingMetadataTransformsCheck).not.toHaveBeenCalled();
      });
    });

    describe('package policy post delete', () => {
      const invokeDelete = async (deleted: PostDeletePackagePoliciesResponse) => {
        const soClientMock = endpointServicesMock.savedObjects.createInternalScopedSoClient();

        (soClientMock.find as jest.Mock).mockResolvedValue({
          total: 0,
          saved_objects: [],
          page: 1,
          per_page: 10,
        });
        exceptionListClient.findExceptionListsItem = jest
          .fn()
          .mockResolvedValue({ data: [], total: 0 });

        await getPackagePolicyDeleteCallback(endpointServicesMock)(
          deleted,
          soClientMock,
          endpointServicesMock.getInternalEsClient()
        );
      };

      it('resets the CCS cache and requests a metadata transforms check when an endpoint policy is deleted', async () => {
        await invokeDelete(deletePackagePolicyMock());

        expectRefreshed();
      });

      it('does nothing when no endpoint policy is deleted', async () => {
        await invokeDelete(
          deletePackagePolicyMock().map((deleted) => ({
            ...deleted,
            package: { name: 'system', title: 'System', version: '1.0.0' },
          }))
        );

        expectNotRefreshed();
      });
    });

    describe('agent policy post update', () => {
      it('resets the CCS cache and requests a metadata transforms check when the agent policy holds an endpoint policy', async () => {
        await getAgentPolicyPostUpdateCallback(endpointServicesMock)({
          ...generator.generateAgentPolicy(),
          package_policies: [nonEndpointPolicy, endpointPolicy],
        });

        expectRefreshed();
      });

      it('does nothing when the agent policy holds no endpoint policy', async () => {
        await getAgentPolicyPostUpdateCallback(endpointServicesMock)({
          ...generator.generateAgentPolicy(),
          package_policies: [nonEndpointPolicy],
        });

        expectNotRefreshed();
      });
    });
  });
});
