/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { merge } from 'lodash';
import { coreMock } from '@kbn/core/server/mocks';
import { typeRegistryMock } from '@kbn/core-saved-objects-base-server-mocks';
import { plugin as encryptedSavedObjects } from '@kbn/encrypted-saved-objects-plugin/server';
import { SYNTHETICS_MONITOR_ENCRYPTED_TYPE } from '../../saved_objects/synthetics_monitor/synthetics_monitor_config';
import { formatSecrets } from '../../synthetics_service/utils';
import { editSyntheticsMonitorRoute, syncEditedMonitor } from './edit_monitor';
import type { SavedObject } from '@kbn/core/server';
import { PACKAGE_POLICY_SAVED_OBJECT_TYPE } from '@kbn/fleet-plugin/common';
import { ConfigKey } from '../../../common/runtime_types';
import type {
  EncryptedSyntheticsMonitorAttributes,
  SyntheticsMonitor,
  SyntheticsMonitorWithSecretsAttributes,
} from '../../../common/runtime_types';
import { getRouteContextMock } from '../../mocks/route_context_mock';
import { SecretConnectionError } from '../../synthetics_service/get_secret_connection';

jest.mock('@kbn/fleet-plugin/server/services/package_policy', () => ({
  getPackagePolicySavedObjectType: jest.fn().mockResolvedValue('fleet-package-policies'),
}));

jest.mock('../telemetry/monitor_upgrade_sender', () => ({
  sendTelemetryEvents: jest.fn(),
  formatTelemetryUpdateEvent: jest.fn(),
}));

// Only used by editSyntheticsMonitorRoute (not syncEditedMonitor, tested below),
// mocked here to reach the route's space-authorization check without exercising
// the full monitor/location validation and normalization pipeline.
jest.mock('./monitor_locations_utils', () => ({
  assertCanPerformMonitorBulkActionInAllSpaces: jest.fn(),
  validateMonitorPrivateLocationSpaces: jest.fn().mockReturnValue(null),
}));

jest.mock('./monitor_validation', () => {
  const actual = jest.requireActual('./monitor_validation');
  return {
    ...actual,
    validateMonitor: jest.fn(),
    normalizeAPIConfig: jest.fn(),
  };
});

jest.mock('./formatters/saved_object_to_monitor', () => ({
  mergeSourceMonitor: jest.fn(),
  mapSavedObjectToMonitor: jest.fn(),
}));

describe('syncEditedMonitor', () => {
  const editedMonitor = {
    type: 'http',
    enabled: true,
    schedule: {
      number: '3',
      unit: 'm',
    },
    name: 'my mon',
    locations: [
      {
        id: 'test_location',
        isServiceManaged: true,
      },
    ],
    urls: 'http://google.com',
    max_redirects: '0',
    password: '',
    proxy_url: '',
    id: '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d',
    fields: { config_id: '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d' },
    fields_under_root: true,
  } as unknown as SyntheticsMonitor;

  const previousMonitor = {
    id: '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d',
    attributes: { name: editedMonitor.name, locations: [] } as any,
    type: 'synthetics-monitor',
    references: [],
  } as SavedObject<EncryptedSyntheticsMonitorAttributes>;

  const { routeContext, serviceManagedLocations, serverMock } = getRouteContextMock();
  serviceManagedLocations.editMonitors = jest.fn();
  routeContext.syntheticsMonitorClient.getMaintenanceWindows = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('includes the isEdit flag', async () => {
    await syncEditedMonitor({
      normalizedMonitor: editedMonitor,
      decryptedPreviousMonitor:
        previousMonitor as unknown as SavedObject<SyntheticsMonitorWithSecretsAttributes>,
      routeContext,
      spaceId: 'test-space',
    });

    expect(serviceManagedLocations.editMonitors).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          configId: '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d',
        }),
      ]),
      true,
      undefined
    );

    expect(serverMock.authSavedObjectsClient?.update).toHaveBeenCalledWith(
      'synthetics-monitor',
      '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d',
      expect.objectContaining({
        enabled: true,
      }),
      expect.any(Object)
    );
  });

  it.each(['rejects', 'reports a failed policy'])(
    'can decrypt the original schedule and secrets after Fleet %s',
    async (failure) => {
      const eso = await encryptedSavedObjects(
        coreMock.createPluginInitializerContext({
          encryptionKey: 'x'.repeat(32),
          keyRotation: { decryptionOnlyKeys: [] },
        })
      );
      const setup = eso.setup(coreMock.createSetup());
      setup.registerType(SYNTHETICS_MONITOR_ENCRYPTED_TYPE);
      const encryption = setup.__testCreateDangerousExtension(typeRegistryMock.create());
      const { routeContext: context } = getRouteContextMock();
      const descriptor = { id: previousMonitor.id, type: SYNTHETICS_MONITOR_ENCRYPTED_TYPE.type };
      const original = {
        ...editedMonitor,
        locations: [
          { id: 'loc-1', label: 'Private', agentPolicyId: 'agent-1', isServiceManaged: false },
        ],
        password: 'test-secret',
      };
      const attributes = formatSecrets(original);
      const update = jest.fn().mockResolvedValue({ ...descriptor, version: 'edited' });
      context.savedObjectsClient.update = update;
      const error = new Error('Fleet failed');
      context.syntheticsMonitorClient.editMonitors =
        failure === 'rejects'
          ? jest.fn().mockRejectedValue(error)
          : jest.fn().mockResolvedValue({ failedPolicyUpdates: [{ error }] });

      await expect(
        syncEditedMonitor({
          normalizedMonitor: {
            ...original,
            schedule: { ...original.schedule, cron: '*/5 * * * *', timezone: 'UTC', number: '5' },
          },
          decryptedPreviousMonitor: { ...descriptor, attributes, references: [] },
          routeContext: context,
          spaceId: 'default',
        })
      ).rejects.toThrow('Fleet failed');

      const [[, , edited], [type, id, restored, options]] = update.mock.calls;
      expect(edited.schedule.cron).toBe('*/5 * * * *');
      // Core encrypts the submitted attributes before applying its default deep merge.
      const encrypted = await encryption.encryptAttributes({ type, id }, restored);
      expect(encrypted.secrets).not.toEqual(attributes.secrets);
      const stored = options?.mergeAttributes === false ? encrypted : merge({}, edited, encrypted);
      const result = await encryption.decryptOrStripResponseAttributes({
        ...descriptor,
        attributes: stored,
        references: [],
      });
      expect(result.attributes.secrets).toEqual(attributes.secrets);
      expect(result.attributes.schedule).toEqual(original.schedule);
      expect(options).toMatchObject({ version: 'edited', references: [] });
    }
  );

  it('does not overwrite a concurrent change when the saved object write fails', async () => {
    const { routeContext: context } = getRouteContextMock();
    const update = jest.fn().mockRejectedValue(new Error('version conflict'));
    context.savedObjectsClient.update = update;
    context.syntheticsMonitorClient.editMonitors = jest.fn().mockResolvedValue({});
    await expect(
      syncEditedMonitor({
        normalizedMonitor: editedMonitor,
        decryptedPreviousMonitor: { ...previousMonitor, attributes: formatSecrets(editedMonitor) },
        routeContext: context,
        spaceId: 'default',
      })
    ).rejects.toThrow('version conflict');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('passes package policy references when monitor has private locations', async () => {
    const monitorWithPrivateLocation = {
      ...editedMonitor,
      locations: [
        { id: 'loc-1', label: 'loc-1', agentPolicyId: 'agent-1', isServiceManaged: false },
      ],
    } as unknown as SyntheticsMonitor;

    (serverMock.authSavedObjectsClient?.update as jest.Mock).mockResolvedValue({
      id: '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d',
      type: 'synthetics-monitor',
      attributes: {},
      references: [],
    });

    routeContext.syntheticsMonitorClient.editMonitors = jest.fn().mockResolvedValue({
      failedPolicyUpdates: [],
      publicSyncErrors: [],
    });

    await syncEditedMonitor({
      normalizedMonitor: monitorWithPrivateLocation,
      decryptedPreviousMonitor:
        previousMonitor as unknown as SavedObject<SyntheticsMonitorWithSecretsAttributes>,
      routeContext,
      spaceId: 'test-space',
    });

    expect(serverMock.authSavedObjectsClient?.update).toHaveBeenCalledWith(
      'synthetics-monitor',
      '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d',
      expect.any(Object),
      expect.objectContaining({
        references: [
          {
            id: '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d-loc-1',
            name: '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d-loc-1',
            type: PACKAGE_POLICY_SAVED_OBJECT_TYPE,
          },
        ],
      })
    );
  });

  it('does not pass references when monitor has no private locations', async () => {
    // editedMonitor only has a service-managed (public) location
    await syncEditedMonitor({
      normalizedMonitor: editedMonitor,
      decryptedPreviousMonitor:
        previousMonitor as unknown as SavedObject<SyntheticsMonitorWithSecretsAttributes>,
      routeContext,
      spaceId: 'test-space',
    });

    expect(serverMock.authSavedObjectsClient?.update).toHaveBeenCalledWith(
      'synthetics-monitor',
      '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d',
      expect.any(Object),
      expect.objectContaining({ references: undefined })
    );
  });
});

describe('editSyntheticsMonitorRoute', () => {
  const monitorId = '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d';

  beforeEach(() => {
    jest.clearAllMocks();

    const { validateMonitor, normalizeAPIConfig } = jest.requireMock('./monitor_validation');
    normalizeAPIConfig.mockImplementation((m: Record<string, unknown>) => ({ formattedConfig: m }));
    validateMonitor.mockImplementation((m: Record<string, unknown>) => ({
      valid: true,
      reason: '',
      details: '',
      payload: m,
      decodedMonitor: m,
    }));

    // Drop the previous monitor's `locations` from the merge so the edit is
    // treated as a private-only, location-unchanged update - keeping this test
    // focused on space authorization instead of the location-parsing paths.
    const { mergeSourceMonitor } = jest.requireMock('./formatters/saved_object_to_monitor');
    mergeSourceMonitor.mockImplementation(
      (prevAttrs: Record<string, unknown>, patch: Record<string, unknown>) => {
        const { locations, ...restPrev } = prevAttrs;
        return { ...restPrev, ...patch };
      }
    );
  });

  it("authorizes the union of the monitor's previous and newly-submitted spaces, not just the new ones", async () => {
    const { assertCanPerformMonitorBulkActionInAllSpaces } = jest.requireMock(
      './monitor_locations_utils'
    );
    const forbidden = { status: 403 };
    assertCanPerformMonitorBulkActionInAllSpaces.mockResolvedValue(forbidden);

    const { routeContext } = getRouteContextMock();
    routeContext.request = {
      params: { id: monitorId },
      query: {},
      body: { [ConfigKey.KIBANA_SPACES]: ['space-a'] },
    } as any;
    routeContext.spaceId = 'default';
    routeContext.monitorConfigRepository.getDecrypted = jest.fn().mockResolvedValue({
      decryptedMonitor: {
        id: monitorId,
        type: 'synthetics-monitor-multi-space',
        // The monitor currently lives in both spaces; the request below drops
        // 'space-b' from KIBANA_SPACES without the caller having update rights
        // there.
        namespaces: ['space-a', 'space-b'],
      },
      normalizedMonitor: {
        id: monitorId,
        attributes: {
          origin: 'ui',
          [ConfigKey.MONITOR_TYPE]: 'http',
          [ConfigKey.REVISION]: 3,
          locations: [
            { id: 'pl-1', label: 'PL 1', isServiceManaged: false, agentPolicyId: 'ap-1' },
          ],
        },
      },
    });

    const result = await editSyntheticsMonitorRoute().handler(routeContext);

    expect(result).toBe(forbidden);
    expect(assertCanPerformMonitorBulkActionInAllSpaces).toHaveBeenCalledTimes(1);
    const [, spacesArg] = assertCanPerformMonitorBulkActionInAllSpaces.mock.calls[0];
    // 'space-b' was dropped from the submitted payload but must still be
    // authorized - removing a monitor from a space is itself a change that
    // requires bulk_update privileges there.
    expect(spacesArg).toEqual(expect.arrayContaining(['space-a', 'space-b']));
    expect(spacesArg).toHaveLength(2);
  });

  describe('params that are not a JSON object', () => {
    const editWithParams = async (storedParams: string, body: Record<string, unknown>) => {
      const { assertCanPerformMonitorBulkActionInAllSpaces } = jest.requireMock(
        './monitor_locations_utils'
      );
      // Reaching the space authorization check means params validation let the edit through.
      const forbidden = { status: 403 };
      assertCanPerformMonitorBulkActionInAllSpaces.mockResolvedValue(forbidden);
      const { normalizeAPIConfig } = jest.requireMock('./monitor_validation');
      normalizeAPIConfig.mockImplementation(
        jest.requireActual('./monitor_validation').normalizeAPIConfig
      );

      const { routeContext } = getRouteContextMock();
      routeContext.request = { params: { id: monitorId }, query: {}, body } as any;
      routeContext.spaceId = 'default';
      routeContext.response = {
        badRequest: jest.fn((r) => r),
        customError: jest.fn((r) => r),
      } as any;
      routeContext.monitorConfigRepository.getDecrypted = jest.fn().mockResolvedValue({
        decryptedMonitor: { id: monitorId, type: 'synthetics-monitor', namespaces: ['default'] },
        normalizedMonitor: {
          id: monitorId,
          attributes: {
            origin: 'ui',
            [ConfigKey.MONITOR_TYPE]: 'browser',
            [ConfigKey.PARAMS]: storedParams,
            locations: [],
          },
        },
      });

      const result = await editSyntheticsMonitorRoute().handler(routeContext);
      return { result, forbidden, response: routeContext.response };
    };

    it('does not re-reject unchanged stored params on an unrelated edit', async () => {
      const { result, forbidden } = await editWithParams('["secret"]', {
        [ConfigKey.ENABLED]: false,
      });

      expect(result).toBe(forbidden);
    });

    it('rejects an edit that sets params to something that is not a JSON object', async () => {
      const { result, forbidden, response } = await editWithParams('{"token":"secret"}', {
        [ConfigKey.PARAMS]: '["secret"]',
      });

      expect(result).not.toBe(forbidden);
      expect(response.badRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({
            message: 'Invalid params: Params must be a JSON object.',
          }),
        })
      );
    });
  });

  it('returns 400 Bad Request when syncing fails with SecretConnectionError', async () => {
    const { assertCanPerformMonitorBulkActionInAllSpaces } = jest.requireMock(
      './monitor_locations_utils'
    );
    assertCanPerformMonitorBulkActionInAllSpaces.mockResolvedValue(undefined);
    const { validateMonitor } = jest.requireMock('./monitor_validation');
    const privateLocations = [
      { id: 'pl-1', label: 'PL 1', isServiceManaged: false, agentPolicyId: 'ap-1' },
    ];
    validateMonitor.mockImplementation((m: Record<string, unknown>) => ({
      valid: true,
      reason: '',
      details: '',
      payload: m,
      decodedMonitor: { ...m, id: monitorId, locations: privateLocations },
    }));

    const { routeContext } = getRouteContextMock();
    routeContext.request = {
      params: { id: monitorId },
      query: {},
      body: { [ConfigKey.ENABLED]: true },
    } as any;
    routeContext.spaceId = 'default';
    routeContext.response = {
      badRequest: jest.fn((r) => r),
      customError: jest.fn((r) => r),
    } as any;
    routeContext.monitorConfigRepository.getDecrypted = jest.fn().mockResolvedValue({
      decryptedMonitor: {
        id: monitorId,
        type: 'synthetics-monitor',
        namespaces: ['default'],
        attributes: { locations: privateLocations },
      },
      normalizedMonitor: {
        id: monitorId,
        attributes: {
          origin: 'ui',
          [ConfigKey.MONITOR_TYPE]: 'http',
          locations: privateLocations,
        },
      },
    });
    routeContext.monitorConfigRepository.update = jest.fn().mockResolvedValue({
      id: monitorId,
      type: 'synthetics-monitor',
      attributes: {},
      references: [],
    });
    routeContext.syntheticsMonitorClient.getMaintenanceWindows = jest.fn().mockResolvedValue([]);
    routeContext.syntheticsMonitorClient.editMonitors = jest.fn().mockResolvedValue({
      failedPolicyUpdates: [
        {
          monitorId,
          error: new SecretConnectionError('Fleet secret storage is not enabled'),
        },
      ],
      publicSyncErrors: [],
    });

    await editSyntheticsMonitorRoute().handler(routeContext);

    expect(routeContext.response.customError).not.toHaveBeenCalled();
    expect(routeContext.response.badRequest).toHaveBeenCalledWith({
      body: { message: 'Fleet secret storage is not enabled' },
    });
  });
});
