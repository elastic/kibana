/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { loggerMock } from '@kbn/logging-mocks';
import type { CoreStart } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { SyntheticsMonitorClient } from './synthetics_monitor_client';
import { ServiceManagedLocations } from '../service_managed_locations';
import times from 'lodash/times';
import type { MonitorFields, SyntheticsMonitorWithId } from '../../../common/runtime_types';
import { LocationStatus } from '../../../common/runtime_types';
import { mockEncryptedSO } from '../utils/mocks';
import type { SyntheticsServerSetup } from '../../types';
import type { PrivateLocationAttributes } from '../../runtime_types/private_locations';

const mockCoreStart = coreMock.createStart() as CoreStart;

mockCoreStart.elasticsearch.client.asInternalUser.license.get = jest.fn().mockResolvedValue({
  license: {
    status: 'active',
    uid: 'c5788419-1c6f-424a-9217-da7a0a9151a0',
    type: 'platinum',
    issue_date: '2022-11-29T00:00:00.000Z',
    issue_date_in_millis: 1669680000000,
    expiry_date: '2024-12-31T23:59:59.999Z',
    expiry_date_in_millis: 1735689599999,
    max_nodes: 100,
    max_resource_units: null,
    issued_to: 'Elastic - INTERNAL (development environments)',
    issuer: 'API',
    start_date_in_millis: 1669680000000,
  },
});

describe('SyntheticsMonitorClient', () => {
  const mockEsClient = {
    search: jest.fn(),
  };

  const logger = loggerMock.create();

  const serverMock: SyntheticsServerSetup = {
    logger,
    syntheticsEsClient: mockEsClient,
    authSavedObjectsClient: {
      bulkUpdate: jest.fn(),
      get: jest.fn(),
    },
    basePath: {
      publicBaseUrl: 'https://localhost:5601',
    },
    config: {
      service: {
        username: 'dev',
        password: '12345',
        manifestUrl: 'http://localhost:8080/api/manifest',
      },
    },
    encryptedSavedObjects: mockEncryptedSO(),
  } as unknown as SyntheticsServerSetup;

  const serviceManagedLocations = new ServiceManagedLocations(serverMock);

  serviceManagedLocations.addMonitors = jest.fn();
  serviceManagedLocations.editMonitors = jest.fn();
  serviceManagedLocations.deleteMonitors = jest.fn();
  // the clients created below share this default; individual tests override it per instance
  SyntheticsMonitorClient.prototype.getMaintenanceWindows = jest.fn();

  const locations = times(3).map((n) => {
    return {
      id: `loc-${n}`,
      label: `Location ${n}`,
      url: `https://example.com/${n}`,
      geo: {
        lat: 0,
        lon: 0,
      },
      isServiceManaged: true,
      status: LocationStatus.GA,
    };
  });

  const privateLocations: PrivateLocationAttributes[] = times(1).map((n) => {
    return {
      id: `loc-${n}`,
      label: 'Test private location',
      geo: {
        lat: 0,
        lon: 0,
      },
      isServiceManaged: false,
      agentPolicyId: `loc-${n}`,
    };
  });

  const monitor = {
    type: 'http',
    enabled: true,
    schedule: {
      number: '3',
      unit: 'm',
    },
    name: 'my mon',
    locations,
    urls: 'http://google.com',
    max_redirects: '0',
    password: '',
    proxy_url: '',
    id: '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d',
    fields: { config_id: '7af7e2f0-d5dc-11ec-87ac-bdfdb894c53d' },
    fields_under_root: true,
    secrets: '{}',
  } as unknown as MonitorFields;

  const previousMonitor: any = {
    attributes: { ...monitor },
  };

  it('should add a monitor', async () => {
    locations[1].isServiceManaged = false;

    const id = 'test-id-1';
    const client = new SyntheticsMonitorClient(serviceManagedLocations, serverMock);
    client.privateLocationAPI.createPackagePolicies = jest.fn();

    await client.addMonitors([{ monitor, id }], privateLocations, 'test-space');

    expect(serviceManagedLocations.addMonitors).toHaveBeenCalledTimes(1);
    expect(client.privateLocationAPI.createPackagePolicies).toHaveBeenCalledTimes(1);
  });

  it('uses supplied maintenance windows instead of fetching them again', async () => {
    const id = 'test-id-1';
    const client = new SyntheticsMonitorClient(serviceManagedLocations, serverMock);
    client.privateLocationAPI.createPackagePolicies = jest.fn();
    const maintenanceWindows: [] = [];
    const getMaintenanceWindows = client.getMaintenanceWindows as jest.Mock;
    getMaintenanceWindows.mockClear();

    await client.addMonitors([{ monitor, id }], privateLocations, 'test-space', maintenanceWindows);

    expect(getMaintenanceWindows).not.toHaveBeenCalled();
  });

  it('creates package policies only for the given private location', async () => {
    const client = new SyntheticsMonitorClient(serviceManagedLocations, serverMock);
    client.privateLocationAPI.createPackagePolicies = jest
      .fn()
      .mockResolvedValue({ created: [], failed: [] });
    const monitorOnTwoLocations = {
      ...monitor,
      locations: [
        { id: 'loc-0', isServiceManaged: false },
        { id: 'loc-1', isServiceManaged: false },
        { id: 'loc-0', isServiceManaged: true },
      ],
    } as unknown as MonitorFields;

    await client.addPrivateLocationPackagePolicies({
      monitors: [{ monitor: monitorOnTwoLocations, id: 'test-id-1' }],
      locationId: 'loc-0',
      allPrivateLocations: privateLocations,
      spaceId: 'test-space',
    });

    const [[configs]] = (client.privateLocationAPI.createPackagePolicies as jest.Mock).mock.calls;
    expect(configs[0].config.locations).toEqual([{ id: 'loc-0', isServiceManaged: false }]);
  });

  it('should edit a monitor', async () => {
    locations[1].isServiceManaged = false;

    const id = 'test-id-1';
    const client = new SyntheticsMonitorClient(serviceManagedLocations, serverMock);
    client.privateLocationAPI.editMonitors = jest.fn().mockResolvedValue({
      failedUpdates: [],
    });

    const result = await client.editMonitors(
      [
        {
          id,
          monitor,
          decryptedPreviousMonitor: previousMonitor,
        },
      ],
      privateLocations,
      'test-space'
    );

    expect(serviceManagedLocations.editMonitors).toHaveBeenCalledTimes(1);
    expect(client.privateLocationAPI.editMonitors).toHaveBeenCalledTimes(1);
    expect(result.failedPolicyUpdates).toEqual([]);
  });

  it('deletes a monitor from location, if location is removed from monitor', async () => {
    locations[1].isServiceManaged = false;

    const id = 'test-id-1';
    const client = new SyntheticsMonitorClient(serviceManagedLocations, serverMock);
    serviceManagedLocations.editMonitors = jest.fn();
    client.privateLocationAPI.editMonitors = jest.fn().mockResolvedValue({
      failedUpdates: [],
    });

    monitor.locations = previousMonitor.attributes.locations.filter(
      (loc: any) => loc.id !== locations[0].id
    );

    await client.editMonitors(
      [
        {
          monitor,
          id,
          decryptedPreviousMonitor: previousMonitor,
        },
      ],
      privateLocations,
      'test-space'
    );

    expect(serviceManagedLocations.editMonitors).toHaveBeenCalledTimes(1);
    expect(serviceManagedLocations.editMonitors).toHaveBeenCalledWith(
      [
        {
          monitor,
          configId: id,
          kibanaUrl: 'https://localhost:5601',
          params: {
            username: 'elastic',
          },
          spaceId: 'test-space',
        },
      ],
      true,
      undefined
    );
    expect(serviceManagedLocations.deleteMonitors).toHaveBeenCalledTimes(1);
    // only the public location that was removed from the monitor is deleted at the service
    expect(serviceManagedLocations.deleteMonitors).toHaveBeenCalledWith([
      expect.objectContaining({
        spaceId: 'test-space',
        monitor: expect.objectContaining({ locations: [locations[0]] }),
      }),
    ]);
    expect(client.privateLocationAPI.editMonitors).toHaveBeenCalledTimes(1);
  });

  it('should delete a monitor', async () => {
    locations[1].isServiceManaged = false;

    const client = new SyntheticsMonitorClient(serviceManagedLocations, serverMock);
    client.privateLocationAPI.deleteMonitors = jest.fn();
    serviceManagedLocations.deleteMonitors = jest.fn();

    await client.deleteMonitors([monitor as unknown as SyntheticsMonitorWithId], 'test-space');

    expect(serviceManagedLocations.deleteMonitors).toHaveBeenCalledTimes(1);
    expect(serviceManagedLocations.deleteMonitors).toHaveBeenCalledWith([
      {
        spaceId: 'test-space',
        monitor,
        configId: (monitor as any).config_id,
        params: {},
      },
    ]);
    expect(client.privateLocationAPI.deleteMonitors).toHaveBeenCalledTimes(1);
  });

  it('should apply maintenance windows to package policy in non-default space', async () => {
    locations[1].isServiceManaged = false;

    const id = 'test-id-1';
    const spaceId = 'my-custom-space';
    const maintenanceWindows = [
      {
        id: 'mw-1',
        title: 'Scheduled Maintenance',
        enabled: true,
        duration: 3600000,
        expirationDate: '2026-02-01T00:00:00.000Z',
      },
      {
        id: 'mw-2',
        title: 'Weekend Maintenance',
        enabled: true,
        duration: 7200000,
        expirationDate: '2026-03-01T00:00:00.000Z',
      },
    ];

    const client = new SyntheticsMonitorClient(serviceManagedLocations, serverMock);
    client.privateLocationAPI.createPackagePolicies = jest.fn();
    client.getMaintenanceWindows = jest.fn().mockResolvedValue(maintenanceWindows);

    await client.addMonitors([{ monitor, id }], privateLocations, spaceId);

    // Verify maintenance windows were fetched for the correct space
    expect(client.getMaintenanceWindows).toHaveBeenCalledWith(spaceId);

    // Verify package policies were created with maintenance windows
    expect(client.privateLocationAPI.createPackagePolicies).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          config: expect.objectContaining({
            id: monitor.id,
          }),
        }),
      ]),
      privateLocations,
      spaceId,
      maintenanceWindows
    );
  });

  it('should apply maintenance windows when editing monitor in non-default space', async () => {
    locations[1].isServiceManaged = false;

    const id = 'test-id-1';
    const spaceId = 'my-custom-space';
    const maintenanceWindows = [
      {
        id: 'mw-1',
        title: 'Scheduled Maintenance',
        enabled: true,
        duration: 3600000,
        expirationDate: '2026-02-01T00:00:00.000Z',
      },
    ];

    const client = new SyntheticsMonitorClient(serviceManagedLocations, serverMock);
    client.privateLocationAPI.editMonitors = jest.fn().mockResolvedValue({});
    client.getMaintenanceWindows = jest.fn().mockResolvedValue(maintenanceWindows);

    await client.editMonitors(
      [
        {
          id,
          monitor,
          decryptedPreviousMonitor: previousMonitor,
        },
      ],
      privateLocations,
      spaceId
    );

    // Verify maintenance windows were fetched for the correct space
    expect(client.getMaintenanceWindows).toHaveBeenCalledWith(spaceId);

    // Verify monitors were edited with maintenance windows
    expect(client.privateLocationAPI.editMonitors).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          config: expect.objectContaining({
            id: monitor.id,
          }),
        }),
      ]),
      privateLocations,
      spaceId,
      maintenanceWindows
    );
  });

  describe('testNowConfigs', () => {
    const testNow = (createPackagePolicies: jest.Mock, runMonitorOnce: jest.Mock) => {
      const client = new SyntheticsMonitorClient(serviceManagedLocations, serverMock);
      client.privateLocationAPI.createPackagePolicies = createPackagePolicies;
      serviceManagedLocations.runMonitorOnce = runMonitorOnce;
      client.getSyntheticsParams = jest.fn().mockResolvedValue({});
      jest.spyOn(client as any, 'formatConfigWithParams').mockResolvedValue({
        formattedConfig: { ...monitor, locations: [{ ...privateLocations[0] }] },
        params: {},
        config: { monitor, id: monitor.id, params: {}, spaceId: 'default' },
      });

      return client.testNowConfigs(
        { monitor, id: monitor.id as string, testRunId: 'run-id' },
        privateLocations,
        'default'
      );
    };

    it('returns the private location errors from the policy creation', async () => {
      const errors = [{ locationId: 'loc-0', error: { reason: 'no complete agent', status: 400 } }];

      const [, result] = await testNow(
        jest.fn().mockResolvedValue({ created: [], failed: [], errors }),
        jest.fn().mockResolvedValue(undefined)
      );

      expect(result).toEqual(errors);
    });

    it('merges public service errors with private location errors', async () => {
      const privateError = { locationId: 'loc-0', error: { reason: 'private', status: 400 } };
      const publicError = { locationId: 'loc-1', error: { reason: 'public', status: 500 } };

      const [, result] = await testNow(
        jest.fn().mockResolvedValue({ created: [], failed: [], errors: [privateError] }),
        jest.fn().mockResolvedValue([publicError])
      );

      expect(result).toEqual([publicError, privateError]);
    });

    it('returns no errors when every location was scheduled', async () => {
      const [, result] = await testNow(
        jest.fn().mockResolvedValue({ created: [{ id: 'tn-1' }], failed: [] }),
        jest.fn().mockResolvedValue(undefined)
      );

      expect(result).toBeUndefined();
    });

    it('resolves params across trusted saved monitor namespaces (test_now_monitor)', async () => {
      const multiSpaceServer = {
        ...serverMock,
        encryptedSavedObjects: mockEncryptedSO({
          params: [
            { attributes: { key: 'def_key', value: 'def_val' }, namespaces: ['default'] },
            { attributes: { key: 's1_key', value: 's1_val' }, namespaces: ['space1'] },
            { attributes: { key: 's2_key', value: 's2_val' }, namespaces: ['space2'] },
            { attributes: { key: 'global_key', value: 'global_val' }, namespaces: ['*'] },
          ],
        }),
      } as unknown as SyntheticsServerSetup;
      const client = new SyntheticsMonitorClient(serviceManagedLocations, multiSpaceServer);
      const createPackagePolicies = jest.fn().mockResolvedValue({ created: [], failed: [] });
      client.privateLocationAPI.createPackagePolicies = createPackagePolicies;
      serviceManagedLocations.runMonitorOnce = jest.fn().mockResolvedValue(undefined);

      const browserMonitor = {
        ...monitor,
        type: 'browser',
        locations: [{ ...privateLocations[0] }],
        spaces: ['default', 'space1'],
      } as unknown as MonitorFields;

      await client.testNowConfigs(
        {
          monitor: browserMonitor,
          id: 'mon-a',
          testRunId: 'run-1',
          namespaces: ['default', 'space1'],
        },
        privateLocations,
        'default'
      );

      const [configs] = createPackagePolicies.mock.calls[0];
      expect(JSON.parse(configs[0].config.params)).toEqual({
        def_key: 'def_val',
        s1_key: 's1_val',
        global_key: 'global_val',
      });
      expect(configs[0].globalParams).toEqual({
        def_key: 'def_val',
        s1_key: 's1_val',
        global_key: 'global_val',
      });
    });

    it('restricts run-once (untrusted draft without namespaces) to the active request space', async () => {
      const multiSpaceServer = {
        ...serverMock,
        encryptedSavedObjects: mockEncryptedSO({
          params: [
            { attributes: { key: 'def_key', value: 'def_val' }, namespaces: ['default'] },
            { attributes: { key: 'secret_other_space', value: 'leaked!' }, namespaces: ['space1'] },
            { attributes: { key: 'global_key', value: 'global_val' }, namespaces: ['*'] },
          ],
        }),
      } as unknown as SyntheticsServerSetup;
      const client = new SyntheticsMonitorClient(serviceManagedLocations, multiSpaceServer);
      const createPackagePolicies = jest.fn().mockResolvedValue({ created: [], failed: [] });
      client.privateLocationAPI.createPackagePolicies = createPackagePolicies;
      serviceManagedLocations.runMonitorOnce = jest.fn().mockResolvedValue(undefined);

      const untrustedDraft = {
        ...monitor,
        type: 'browser',
        locations: [{ ...privateLocations[0] }],
        // User-supplied draft claims access to space1, but caller only checked default
        spaces: ['default', 'space1'],
      } as unknown as MonitorFields;

      await client.testNowConfigs(
        { monitor: untrustedDraft, id: 'draft-1', testRunId: 'run-2' },
        privateLocations,
        'default',
        true
      );

      const [configs] = createPackagePolicies.mock.calls[0];
      expect(JSON.parse(configs[0].config.params)).toEqual({
        def_key: 'def_val',
        global_key: 'global_val',
      });
      expect(configs[0].globalParams).not.toHaveProperty('secret_other_space');
    });
  });

  describe('multi-space global param resolution', () => {
    const buildMultiSpaceClient = () => {
      const multiSpaceServer = {
        ...serverMock,
        encryptedSavedObjects: mockEncryptedSO({
          params: [
            { attributes: { key: 'def_key', value: 'def_val' }, namespaces: ['default'] },
            { attributes: { key: 's1_key', value: 's1_val' }, namespaces: ['space1'] },
            { attributes: { key: 's2_key', value: 's2_val' }, namespaces: ['space2'] },
            { attributes: { key: 'global_key', value: 'global_val' }, namespaces: ['*'] },
          ],
        }),
      } as unknown as SyntheticsServerSetup;
      const client = new SyntheticsMonitorClient(serviceManagedLocations, multiSpaceServer);
      client.getMaintenanceWindows = jest.fn().mockResolvedValue([]);
      return client;
    };

    it('resolves params across all spaces of a monitor on addMonitors', async () => {
      const client = buildMultiSpaceClient();
      const createPackagePolicies = jest.fn().mockResolvedValue({ created: [], failed: [] });
      client.privateLocationAPI.createPackagePolicies = createPackagePolicies;
      serviceManagedLocations.addMonitors = jest.fn().mockResolvedValue(undefined);

      const browserMonitor = {
        ...monitor,
        type: 'browser',
        locations: [{ ...privateLocations[0] }],
        spaces: ['default', 'space1'],
      } as unknown as MonitorFields;

      await client.addMonitors(
        [{ monitor: browserMonitor, id: 'mon-a' }],
        privateLocations,
        'default'
      );

      const [configs] = createPackagePolicies.mock.calls[0];
      expect(JSON.parse(configs[0].config.params)).toEqual({
        def_key: 'def_val',
        s1_key: 's1_val',
        global_key: 'global_val',
      });
      expect(configs[0].globalParams).toEqual({
        def_key: 'def_val',
        s1_key: 's1_val',
        global_key: 'global_val',
      });
    });

    it('resolves per-monitor params across each monitors spaces on batch editMonitors and isolates (*) monitors', async () => {
      const client = buildMultiSpaceClient();
      const editMonitors = jest.fn().mockResolvedValue({ failedUpdates: [] });
      client.privateLocationAPI.editMonitors = editMonitors;
      serviceManagedLocations.editMonitors = jest.fn().mockResolvedValue(undefined);

      const monitorA = {
        ...monitor,
        id: 'mon-a',
        type: 'browser',
        locations: [{ ...privateLocations[0] }],
        spaces: ['default', 'space1'],
      } as unknown as MonitorFields;
      const monitorB = {
        ...monitor,
        id: 'mon-b',
        type: 'browser',
        locations: [{ ...privateLocations[0] }],
        // spaces omitted on payload: should fall back to decryptedPreviousMonitor.namespaces
        spaces: undefined,
      } as unknown as MonitorFields;
      const monitorStar = {
        ...monitor,
        id: 'mon-star',
        type: 'browser',
        locations: [{ ...privateLocations[0] }],
        spaces: ['*'],
      } as unknown as MonitorFields;

      await client.editMonitors(
        [
          {
            monitor: monitorA,
            id: 'mon-a',
            decryptedPreviousMonitor: { ...previousMonitor, namespaces: ['default', 'space1'] },
          },
          {
            monitor: monitorB,
            id: 'mon-b',
            decryptedPreviousMonitor: { ...previousMonitor, namespaces: ['default', 'space2'] },
          },
          {
            monitor: monitorStar,
            id: 'mon-star',
            decryptedPreviousMonitor: { ...previousMonitor, namespaces: ['*'] },
          },
        ],
        privateLocations,
        'default'
      );

      const [sentConfigs] = editMonitors.mock.calls[0];
      const byId = Object.fromEntries(sentConfigs.map((c: any) => [c.config.id, c]));

      expect(JSON.parse(byId['mon-a'].config.params)).toEqual({
        def_key: 'def_val',
        s1_key: 's1_val',
        global_key: 'global_val',
      });
      expect(JSON.parse(byId['mon-b'].config.params)).toEqual({
        def_key: 'def_val',
        s2_key: 's2_val',
        global_key: 'global_val',
      });
      expect(JSON.parse(byId['mon-star'].config.params)).toEqual({
        global_key: 'global_val',
      });
    });

    it('resolves params across monitor namespaces on addPrivateLocationPackagePolicies', async () => {
      const client = buildMultiSpaceClient();
      const createPackagePolicies = jest.fn().mockResolvedValue({ created: [], failed: [] });
      client.privateLocationAPI.createPackagePolicies = createPackagePolicies;

      const browserMonitor = {
        ...monitor,
        type: 'browser',
        locations: [{ ...privateLocations[0] }],
      } as unknown as MonitorFields;

      await client.addPrivateLocationPackagePolicies({
        monitors: [{ monitor: browserMonitor, id: 'mon-a', namespaces: ['default', 'space1'] }],
        locationId: privateLocations[0].id,
        allPrivateLocations: privateLocations,
        spaceId: 'default',
      });

      const [configs] = createPackagePolicies.mock.calls[0];
      expect(JSON.parse(configs[0].config.params)).toEqual({
        def_key: 'def_val',
        s1_key: 's1_val',
        global_key: 'global_val',
      });
    });

    it('keeps inspectMonitor strictly scoped to the active request space to prevent secret exfiltration', async () => {
      const client = buildMultiSpaceClient();
      const inspectPackagePolicy = jest.fn().mockResolvedValue(null);
      client.privateLocationAPI.inspectPackagePolicy = inspectPackagePolicy;
      serviceManagedLocations.inspectMonitor = jest.fn().mockResolvedValue(null);

      const browserMonitor = {
        ...monitor,
        type: 'browser',
        locations: [{ ...privateLocations[0] }],
        spaces: ['default', 'space1'],
      } as unknown as MonitorFields;

      await client.inspectMonitor(
        { monitor: browserMonitor, id: 'mon-a' },
        privateLocations,
        'default',
        false,
        true
      );

      const [{ privateConfig }] = inspectPackagePolicy.mock.calls[0];
      expect(JSON.parse(privateConfig.config.params)).toEqual({
        def_key: 'def_val',
        global_key: 'global_val',
      });
      expect(privateConfig.globalParams).not.toHaveProperty('s1_key');
    });
  });
});
