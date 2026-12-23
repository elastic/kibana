/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { fromKueryExpression } from '@kbn/es-query';
import { loggerMock } from '@kbn/logging-mocks';
import { savedObjectsClientMock, savedObjectsServiceMock } from '@kbn/core/server/mocks';
import { ProjectMonitorFormatter } from './project_monitor_formatter';
import type {
  Locations,
  PrivateLocation,
  ProjectMonitor,
  SyntheticsMonitor,
} from '../../../common/runtime_types';
import { ConfigKey, MonitorTypeEnum, LocationStatus } from '../../../common/runtime_types';
import { DEFAULT_FIELDS } from '../../../common/constants/monitor_defaults';
import { times } from 'lodash';
import { ServiceManagedLocations } from '../service_managed_locations';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { SyntheticsMonitorClient } from '../synthetics_monitor/synthetics_monitor_client';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { formatSecrets } from '../utils';

import * as telemetryHooks from '../../routes/telemetry/monitor_upgrade_sender';
import { formatLocation } from '../../../common/utils/location_formatter';
import * as locationsUtil from '../get_all_locations';
import * as addMonitorBulk from '../../routes/monitor_cruds/bulk_cruds/add_monitor_bulk';
import { mockEncryptedSO } from '../utils/mocks';
import type { SyntheticsServerSetup } from '../../types';
import { MonitorConfigRepository } from '../../services/monitor_config_repository';
import { SCHEDULE_INTERVAL_FIELD } from '../../../common/lib/schedule_to_time';

jest.mock('@kbn/fleet-plugin/server/services/package_policy', () => ({
  getPackagePolicySavedObjectType: jest.fn().mockResolvedValue('fleet-package-policies'),
}));

const testMonitors = [
  {
    type: 'browser',
    throttling: { download: 5, upload: 3, latency: 20 },
    schedule: 3,
    locations: [],
    privateLocations: ['Test private location'],
    params: { url: 'http://localhost:8080' },
    playwrightOptions: {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 11_0 like Mac OS X) AppleWebKit/604.1.38 (KHTML, like Gecko) Version/11.0 Mobile/15A372 Safari/604.1',
      viewport: { width: 375, height: 667 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      headless: true,
    },
    name: 'check if title is present 10 0',
    id: 'check if title is present 10 0',
    tags: [],
    content:
      'UEsDBBQACAAIAAAAIQAAAAAAAAAAAAAAAAAQAAAAYmFzaWMuam91cm5leS50c2WQQU7DQAxF9znFV8QiUUOmXcCCUMQl2NdMnWbKJDMaO6Ilyt0JASQkNv9Z1teTZWNAIqwP5kU4iZGOug863u7uDXsSddbIddCOl0kMX6iPnsVoOAYxryTO1ucwpoGvtUrm+hiSYsLProIoxwp8iWwVM9oUeuTP/9V5k7UhofCscNhj2yx4xN2CzabElOHXWRxsx/YNroU69QwniImFB8Vui5vJzYcKxYRIJ66WTNQL5hL7p1WD9aYi9zQOtgPFGPNqecJ1sCj+tAB6J6erpj4FDcW3qh6TL5u1Mq/8yjn7BFBLBwhGDIWc4QAAAEkBAABQSwECLQMUAAgACAAAACEARgyFnOEAAABJAQAAEAAAAAAAAAAAACAApIEAAAAAYmFzaWMuam91cm5leS50c1BLBQYAAAAAAQABAD4AAAAfAQAAAAA=',
    filter: { match: 'check if title is present 10 0' },
    hash: 'lleklrkelkj',
  },
  {
    type: 'browser',
    throttling: { download: 5, upload: 3, latency: 20 },
    schedule: 3,
    locations: [],
    privateLocations: ['Test private location'],
    params: { url: 'http://localhost:8080' },
    playwrightOptions: {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 11_0 like Mac OS X) AppleWebKit/604.1.38 (KHTML, like Gecko) Version/11.0 Mobile/15A372 Safari/604.1',
      viewport: { width: 375, height: 667 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      headless: true,
    },
    name: 'check if title is present 10 1',
    id: 'check if title is present 10 1',
    tags: [],
    content:
      'UEsDBBQACAAIAAAAIQAAAAAAAAAAAAAAAAAQAAAAYmFzaWMuam91cm5leS50c2WQQU7DQAxF9znFV8QiUUOmXcCCUMQl2NdMnWbKJDMaO6Ilyt0JASQkNv9Z1teTZWNAIqwP5kU4iZGOug863u7uDXsSddbIddCOl0kMX6iPnsVoOAYxryTO1ucwpoGvtUrm+hiSYsLProIoxwp8iWwVM9oUeuTP/9V5k7UhofCscNhj2yx4xN2CzabElOHXWRxsx/YNroU69QwniImFB8Vui5vJzYcKxYRIJ66WTNQL5hL7p1WD9aYi9zQOtgPFGPNqecJ1sCj+tAB6J6erpj4FDcW3qh6TL5u1Mq/8yjn7BFBLBwhGDIWc4QAAAEkBAABQSwECLQMUAAgACAAAACEARgyFnOEAAABJAQAAEAAAAAAAAAAAACAApIEAAAAAYmFzaWMuam91cm5leS50c1BLBQYAAAAAAQABAD4AAAAfAQAAAAA=',
    filter: { match: 'check if title is present 10 1' },
    hash: 'lleklrkelkj',
  },
];

const privateLocations = times(1).map((n) => {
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
}) as PrivateLocation[];

describe('ProjectMonitorFormatter', () => {
  const mockEsClient = {
    search: jest.fn(),
  };
  const logger = loggerMock.create();

  const kibanaRequest = httpServerMock.createKibanaRequest();

  const soClient = savedObjectsClientMock.create();

  const serverMock: SyntheticsServerSetup = {
    logger,
    syntheticsEsClient: mockEsClient,
    authSavedObjectsClient: soClient,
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
    spaces: {
      spacesService: {
        getSpaceId: jest.fn().mockReturnValue('test-space'),
      },
    },
    encryptedSavedObjects: mockEncryptedSO(),
    coreStart: {
      savedObjects: savedObjectsServiceMock.createStartContract(),
    },
    fleet: { runWithCache: async (cb: any) => await cb() },
  } as unknown as SyntheticsServerSetup;

  const serviceManagedLocations = new ServiceManagedLocations(serverMock);

  serviceManagedLocations.addMonitors = jest.fn();
  serviceManagedLocations.editMonitors = jest.fn();
  serviceManagedLocations.deleteMonitors = jest.fn();

  const encryptedSavedObjectsClient = encryptedSavedObjectsMock.createStart().getClient();

  const publicLocations = times(3).map((n) => {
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
  }) as Locations;

  const monitorClient = new SyntheticsMonitorClient(serviceManagedLocations, serverMock);
  monitorClient.getMaintenanceWindows = jest.fn();

  const routeContext = {
    savedObjectsClient: soClient,
    server: serverMock,
    syntheticsMonitorClient: monitorClient,
    request: kibanaRequest,
    monitorConfigRepository: new MonitorConfigRepository(soClient, encryptedSavedObjectsClient),
  } as any;

  jest.spyOn(locationsUtil, 'getAllLocations').mockImplementation(
    async () =>
      ({
        publicLocations,
        privateLocations,
      }) as any
  );

  it('should return validation errors errors', async () => {
    const pushMonitorFormatter = new ProjectMonitorFormatter({
      projectId: 'test-project',
      // @ts-ignore
      spaceId: 5,
      routeContext,
      encryptedSavedObjectsClient,
      monitors: [testMonitors[0]],
    });

    pushMonitorFormatter.getProjectMonitorsForProject = jest.fn().mockResolvedValue([]);

    await pushMonitorFormatter.configureAllProjectMonitors();

    expect({
      createdMonitors: pushMonitorFormatter.createdMonitors,
      updatedMonitors: pushMonitorFormatter.updatedMonitors,
      failedMonitors: pushMonitorFormatter.failedMonitors,
    }).toStrictEqual({
      createdMonitors: [],
      failedMonitors: [
        {
          details: 'spaceId.replace is not a function',
          id: 'check if title is present 10 0',
          payload: testMonitors[0],
          reason: 'Failed to create or update monitor',
        },
      ],
      updatedMonitors: [],
    });
  });
  it('should return invalid schedule error', async () => {
    const invalidMonitor = {
      ...testMonitors[0],
      schedule: '3m',
    };
    const pushMonitorFormatter = new ProjectMonitorFormatter({
      projectId: 'test-project',
      spaceId: 'default',
      routeContext,
      monitors: [invalidMonitor],
    });

    pushMonitorFormatter.getProjectMonitorsForProject = jest.fn().mockResolvedValue([]);

    await pushMonitorFormatter.configureAllProjectMonitors();

    expect({
      createdMonitors: pushMonitorFormatter.createdMonitors,
      updatedMonitors: pushMonitorFormatter.updatedMonitors,
      failedMonitors: pushMonitorFormatter.failedMonitors,
    }).toStrictEqual({
      createdMonitors: [],
      failedMonitors: [
        {
          details: 'Invalid value "3m" supplied to "schedule"',
          id: 'check if title is present 10 0',
          payload: invalidMonitor,
          reason: "Couldn't save or update monitor because of an invalid configuration.",
        },
      ],
      updatedMonitors: [],
    });
  });

  describe('cron schedules', () => {
    const validate = async (monitor: object) => {
      const pushMonitorFormatter = new ProjectMonitorFormatter({
        projectId: 'test-project',
        spaceId: 'default',
        routeContext,
        monitors: [{ ...testMonitors[0], ...monitor }] as ProjectMonitor[],
      });
      await pushMonitorFormatter.init();
      const decoded = pushMonitorFormatter.validateProjectMonitor({
        monitor: { ...testMonitors[0], ...monitor } as ProjectMonitor,
        publicLocations,
        privateLocations,
        isNewMonitor: true,
      });
      return { decoded, failedMonitors: pushMonitorFormatter.failedMonitors };
    };

    beforeEach(() => {
      soClient.find.mockResolvedValue({ saved_objects: [], total: 0, per_page: 0, page: 1 });
    });

    it('derives number and unit from the cron expression', async () => {
      const { decoded, failedMonitors } = await validate({
        schedule: { cron: '30 9 * * 1-5', timezone: 'Asia/Kolkata' },
      });

      expect(failedMonitors).toEqual([]);
      expect(decoded?.[ConfigKey.SCHEDULE]).toEqual({
        number: '4320',
        unit: 'm',
        cron: '30 9 * * 1-5',
        timezone: 'Asia/Kolkata',
      });
    });

    it('defaults the time zone to UTC', async () => {
      const { decoded } = await validate({ schedule: { cron: '*/5 * * * *' } });

      expect(decoded?.[ConfigKey.SCHEDULE]).toEqual({
        number: '5',
        unit: 'm',
        cron: '*/5 * * * *',
        timezone: 'UTC',
      });
    });

    it('rejects Elastic managed locations', async () => {
      const { decoded, failedMonitors } = await validate({
        schedule: { cron: '*/5 * * * *' },
        locations: ['loc-1'],
      });

      expect(decoded).toBeNull();
      expect(failedMonitors).toEqual([
        expect.objectContaining({
          id: testMonitors[0].id,
          details: 'Cron schedules are only supported on private locations.',
        }),
      ]);
    });

    it.each([
      ['an invalid expression', { cron: '0 9 * *' }, 'A cron expression has 5 fields'],
      ['a cron that is not a string', { cron: 5 }, 'supplied to "schedule"'],
      ['a time zone without a cron', { timezone: 'UTC' }, 'supplied to "schedule"'],
      ['an interval sent as an object', { number: '3', unit: 'm' }, 'supplied to "schedule"'],
      ['a cron that is too long', { cron: `${'0,'.repeat(60)}0 9 * * *` }, '<=100 characters'],
    ])('rejects %s', async (_, schedule, details) => {
      const { decoded, failedMonitors } = await validate({ schedule });

      expect(decoded).toBeNull();
      expect(failedMonitors).toEqual([
        expect.objectContaining({
          id: testMonitors[0].id,
          details: expect.stringContaining(details),
        }),
      ]);
    });
  });

  it('returns invalid location error without logging it as a server error', async () => {
    logger.error.mockClear();

    const invalidLocationMonitor = {
      ...testMonitors[0],
      locations: [],
      privateLocations: ['does not exist'],
    };
    const pushMonitorFormatter = new ProjectMonitorFormatter({
      projectId: 'test-project',
      spaceId: 'default',
      routeContext,
      monitors: [invalidLocationMonitor],
    });

    pushMonitorFormatter.getProjectMonitorsForProject = jest.fn().mockResolvedValue([]);

    await pushMonitorFormatter.configureAllProjectMonitors();

    expect({
      createdMonitors: pushMonitorFormatter.createdMonitors,
      updatedMonitors: pushMonitorFormatter.updatedMonitors,
      failedMonitors: pushMonitorFormatter.failedMonitors,
    }).toStrictEqual({
      createdMonitors: [],
      updatedMonitors: [],
      failedMonitors: [
        {
          details:
            "Invalid locations specified. Private Location(s) 'does not exist' not found. Available private locations are 'Test private location'",
          id: 'check if title is present 10 0',
          payload: invalidLocationMonitor,
          reason: "Couldn't save or update monitor because of an invalid configuration.",
        },
      ],
    });

    expect(logger.error).not.toHaveBeenCalled();
  });

  it('does not synchronize project monitors when bulk Saved Object creation has no successes', async () => {
    soClient.bulkCreate.mockImplementation(async () => {
      return {
        saved_objects: [],
      };
    });
    const addMonitors = jest.spyOn(monitorClient, 'addMonitors');

    const pushMonitorFormatter = new ProjectMonitorFormatter({
      projectId: 'test-project',
      spaceId: 'default-space',
      monitors: testMonitors,
      routeContext,
    });

    pushMonitorFormatter.getProjectMonitorsForProject = jest.fn().mockResolvedValue([]);

    await pushMonitorFormatter.configureAllProjectMonitors();

    expect({
      createdMonitors: pushMonitorFormatter.createdMonitors,
      updatedMonitors: pushMonitorFormatter.updatedMonitors,
      failedMonitors: pushMonitorFormatter.failedMonitors,
    }).toEqual({
      createdMonitors: [],
      updatedMonitors: [],
      failedMonitors: [],
    });
    expect(addMonitors).not.toHaveBeenCalled();
    addMonitors.mockRestore();
  });

  it('does not report project monitors as created when the repository returns no Saved Objects', async () => {
    soClient.bulkCreate = jest.fn().mockResolvedValue({ saved_objects: [] });
    const addMonitors = jest.spyOn(monitorClient, 'addMonitors');

    const pushMonitorFormatter = new ProjectMonitorFormatter({
      projectId: 'test-project',
      spaceId: 'default-space',
      monitors: testMonitors,
      routeContext,
    });

    pushMonitorFormatter.getProjectMonitorsForProject = jest.fn().mockResolvedValue([]);

    await pushMonitorFormatter.configureAllProjectMonitors();

    expect({
      createdMonitors: pushMonitorFormatter.createdMonitors,
      updatedMonitors: pushMonitorFormatter.updatedMonitors,
      failedMonitors: pushMonitorFormatter.failedMonitors,
    }).toEqual({
      createdMonitors: [],
      updatedMonitors: [],
      failedMonitors: [],
    });
    expect(addMonitors).not.toHaveBeenCalled();
    addMonitors.mockRestore();
  });

  it('shows errors thrown by fleet api', async () => {
    soClient.bulkCreate = jest
      .fn()
      .mockImplementation(
        (monitors: Array<{ id: string; type: string; attributes: Record<string, unknown> }>) => ({
          saved_objects: monitors.map((monitor) => ({
            id: monitor.id,
            type: monitor.type,
            attributes: monitor.attributes,
          })),
        })
      );
    monitorClient.addMonitors = jest.fn().mockRejectedValue(new Error('Fleet sync failed'));

    const pushMonitorFormatter = new ProjectMonitorFormatter({
      projectId: 'test-project',
      spaceId: 'default-space',
      monitors: testMonitors,
      routeContext,
    });

    pushMonitorFormatter.getProjectMonitorsForProject = jest.fn().mockResolvedValue([]);

    await pushMonitorFormatter.configureAllProjectMonitors();

    expect({
      createdMonitors: pushMonitorFormatter.createdMonitors,
      updatedMonitors: pushMonitorFormatter.updatedMonitors,
      failedMonitors: pushMonitorFormatter.failedMonitors,
    }).toEqual({
      createdMonitors: [],
      updatedMonitors: [],
      failedMonitors: [
        {
          details: 'Fleet sync failed',
          reason: 'Failed to create 2 monitors',
          payload: payloadData,
        },
      ],
    });
  });

  it('does not report monitors rolled back after private-location sync failures as created', async () => {
    const failedMonitor = {
      id: 'failed-monitor-id',
      attributes: { [ConfigKey.JOURNEY_ID]: 'failed-journey' },
    };
    const successfulMonitor = {
      id: 'successful-monitor-id',
      attributes: { [ConfigKey.JOURNEY_ID]: 'successful-journey' },
    };
    const syncNewMonitorBulk = jest.spyOn(addMonitorBulk, 'syncNewMonitorBulk').mockResolvedValue({
      newMonitors: [failedMonitor, successfulMonitor],
      failedMonitors: [{ monitor: failedMonitor, error: new Error('Private sync failed') }],
      errors: [],
    } as unknown as Awaited<ReturnType<typeof addMonitorBulk.syncNewMonitorBulk>>);
    const pushMonitorFormatter = new ProjectMonitorFormatter({
      projectId: 'test-project',
      spaceId: 'default-space',
      monitors: [],
      routeContext,
    });
    const monitors = [
      { [ConfigKey.JOURNEY_ID]: 'failed-journey' },
    ] as unknown as SyntheticsMonitor[];
    const projectMonitorFormatterWithBulkCreate = pushMonitorFormatter as unknown as {
      createMonitorsBulk: (monitorsToCreate: SyntheticsMonitor[]) => Promise<void>;
    };

    try {
      await projectMonitorFormatterWithBulkCreate.createMonitorsBulk(monitors);

      expect(pushMonitorFormatter.createdMonitors).toEqual(['successful-journey']);
      expect(pushMonitorFormatter.failedMonitors).toEqual([
        expect.objectContaining({
          reason: 'Private sync failed',
          details: 'Failed to create monitor: failed-journey',
          payload: monitors,
        }),
      ]);
    } finally {
      syncNewMonitorBulk.mockRestore();
    }
  });

  it('preserves an explicitly configured project monitor namespace when creating monitors', async () => {
    soClient.bulkCreate = jest.fn().mockResolvedValue({ saved_objects: soResult });

    monitorClient.addMonitors = jest.fn().mockReturnValue([]);

    const telemetrySpy = jest
      .spyOn(telemetryHooks, 'sendTelemetryEvents')
      .mockImplementation(jest.fn());

    const pushMonitorFormatter = new ProjectMonitorFormatter({
      projectId: 'test-project',
      spaceId: 'default-space',
      monitors: [{ ...testMonitors[0], namespace: 'default' }, testMonitors[1]],
      routeContext,
    });

    pushMonitorFormatter.getProjectMonitorsForProject = jest.fn().mockResolvedValue([]);

    await pushMonitorFormatter.configureAllProjectMonitors();

    expect(soClient.bulkCreate).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          ...soData[0],
          attributes: {
            ...soData[0].attributes,
            [ConfigKey.NAMESPACE]: 'default',
            [ConfigKey.MONITOR_QUERY_ID]: expect.any(String),
            [ConfigKey.CONFIG_ID]: expect.any(String),
            [SCHEDULE_INTERVAL_FIELD]: 180,
          },
        }),
        expect.objectContaining({
          ...soData[1],
          attributes: {
            ...soData[1].attributes,
            [ConfigKey.MONITOR_QUERY_ID]: expect.any(String),
            [ConfigKey.CONFIG_ID]: expect.any(String),
            [SCHEDULE_INTERVAL_FIELD]: 180,
          },
        }),
      ])
    );

    expect(telemetrySpy).toHaveBeenCalledTimes(2);

    expect({
      createdMonitors: pushMonitorFormatter.createdMonitors,
      updatedMonitors: pushMonitorFormatter.updatedMonitors,
      failedMonitors: pushMonitorFormatter.failedMonitors,
    }).toEqual({
      createdMonitors: ['check if title is present 10 0', 'check if title is present 10 1'],
      updatedMonitors: [],
      failedMonitors: [],
    });
  });

  describe('API Journey monitors on Serverless', () => {
    const apiMonitor = {
      type: MonitorTypeEnum.API,
      id: 'orders-api-health',
      name: 'Orders API health',
      schedule: 1,
      content: 'apiJourney("orders", () => {})',
      privateLocations: ['Test private location'],
    };

    const serverlessRouteContext = {
      ...routeContext,
      server: { ...serverMock, cloud: { isServerlessEnabled: true } },
    };

    it('rejects a brand-new API Journey project monitor', async () => {
      const pushMonitorFormatter = new ProjectMonitorFormatter({
        projectId: 'test-project',
        spaceId: 'default-space',
        monitors: [],
        routeContext: serverlessRouteContext,
      });
      pushMonitorFormatter.getProjectMonitorsForProject = jest.fn().mockResolvedValue([]);
      await pushMonitorFormatter.init();

      const result = pushMonitorFormatter.validateProjectMonitor({
        monitor: apiMonitor,
        publicLocations,
        privateLocations,
        isNewMonitor: true,
      });

      expect(result).toBeNull();
      expect(pushMonitorFormatter.failedMonitors).toEqual([
        expect.objectContaining({
          id: 'orders-api-health',
          reason: 'API Journey monitors are not yet supported on Serverless',
        }),
      ]);
    });

    it('allows re-pushing an already-existing API Journey project monitor unchanged', async () => {
      const pushMonitorFormatter = new ProjectMonitorFormatter({
        projectId: 'test-project',
        spaceId: 'default-space',
        monitors: [],
        routeContext: serverlessRouteContext,
      });
      pushMonitorFormatter.getProjectMonitorsForProject = jest.fn().mockResolvedValue([]);
      await pushMonitorFormatter.init();

      const result = pushMonitorFormatter.validateProjectMonitor({
        monitor: apiMonitor,
        publicLocations,
        privateLocations,
        isNewMonitor: false,
      });

      expect(result).not.toBeNull();
      expect(pushMonitorFormatter.failedMonitors).toEqual([]);
    });
  });

  describe('HTTP monitors with Kerberos or NTLM', () => {
    const httpMonitor = {
      type: MonitorTypeEnum.HTTP,
      id: 'intranet-health',
      name: 'Intranet health',
      schedule: 5,
      urls: 'https://intranet.example.com',
    };
    const kerberos = {
      enabled: true,
      auth_type: 'password',
      realm: 'CORP.LOCAL',
      username: 'svc',
      password: 'secret',
      krb5_conf: '[libdefaults]\n  default_realm = CORP.LOCAL\n',
    };
    const ntlm = { enabled: true, username: 'ntlm-user', password: 'ntlm-pass' };

    const validate = async (monitor: Record<string, unknown>) => {
      const pushMonitorFormatter = new ProjectMonitorFormatter({
        projectId: 'test-project',
        spaceId: 'default-space',
        monitors: [],
        routeContext,
      });
      pushMonitorFormatter.getProjectMonitorsForProject = jest.fn().mockResolvedValue([]);
      await pushMonitorFormatter.init();

      const result = pushMonitorFormatter.validateProjectMonitor({
        monitor: monitor as typeof httpMonitor,
        publicLocations,
        privateLocations,
        isNewMonitor: true,
      });
      return { result, failedMonitors: pushMonitorFormatter.failedMonitors };
    };

    it.each([
      ['Kerberos', { kerberos }],
      ['NTLM', { ntlm }],
    ])('rejects %s on an Elastic managed location', async (_name, auth) => {
      const { result, failedMonitors } = await validate({
        ...httpMonitor,
        ...auth,
        locations: ['loc-0'],
      });

      expect(result).toBeNull();
      expect(failedMonitors).toEqual([
        expect.objectContaining({
          id: 'intranet-health',
          reason: 'Monitor authentication configuration is invalid',
          details: expect.stringContaining('only supported on private locations'),
        }),
      ]);
    });

    it.each([
      ['Kerberos', { kerberos }],
      ['NTLM', { ntlm }],
    ])('allows %s on a private location', async (_name, auth) => {
      const { result, failedMonitors } = await validate({
        ...httpMonitor,
        ...auth,
        privateLocations: ['Test private location'],
      });

      expect(result).not.toBeNull();
      expect(failedMonitors).toEqual([]);
    });
  });

  describe('getProjectMonitorsForProject', () => {
    it.each([
      [
        'quotes and KQL operators',
        'a" or synthetics-monitor-multi-space.attributes.project_id: * or synthetics-monitor-multi-space.attributes.project_id: "b',
      ],
      ['backslash before quote', 'a\\" OR * OR "b'],
      ['literal All project name', 'All'],
    ])('escapes %s in the project_id KQL filter', async (_label, projectId) => {
      const findMock = jest.fn().mockResolvedValue({ saved_objects: [] });
      const formatter = new ProjectMonitorFormatter({
        projectId,
        spaceId: 'default-space',
        monitors: [{ ...testMonitors[0], id: 'All' }] as any,
        routeContext: {
          ...routeContext,
          monitorConfigRepository: { find: findMock },
        } as any,
      });

      await formatter.getProjectMonitorsForProject();

      expect(findMock).toHaveBeenCalledTimes(1);
      const { filter } = findMock.mock.calls[0][0];

      expect(fromKueryExpression(filter)).toEqual({
        type: 'function',
        function: 'and',
        arguments: [
          {
            type: 'function',
            function: 'is',
            arguments: [
              {
                type: 'literal',
                value: 'synthetics-monitor-multi-space.attributes.project_id',
                isQuoted: false,
              },
              { type: 'literal', value: projectId, isQuoted: true },
            ],
          },
          {
            type: 'function',
            function: 'is',
            arguments: [
              {
                type: 'literal',
                value: 'synthetics-monitor-multi-space.attributes.journey_id',
                isQuoted: false,
              },
              { type: 'literal', value: 'All', isQuoted: true },
            ],
          },
        ],
      });
    });

    it('returns empty array without querying when monitors list is empty', async () => {
      const findMock = jest.fn().mockResolvedValue({ saved_objects: [] });
      const formatter = new ProjectMonitorFormatter({
        projectId: 'my-project',
        spaceId: 'default-space',
        monitors: [],
        routeContext: {
          ...routeContext,
          monitorConfigRepository: { find: findMock },
        } as any,
      });

      await expect(formatter.getProjectMonitorsForProject()).resolves.toEqual([]);
      expect(findMock).not.toHaveBeenCalled();
    });
  });
});

const payloadData = [
  {
    ...DEFAULT_FIELDS[MonitorTypeEnum.BROWSER],
    __ui: {
      script_source: {
        file_name: '',
        is_generated_script: false,
      },
    },
    config_id: '',
    custom_heartbeat_id: 'check if title is present 10 0-test-project-default-space',
    enabled: true,
    'filter_journeys.match': 'check if title is present 10 0',
    'filter_journeys.tags': [],
    form_monitor_type: 'multistep',
    ignore_https_errors: false,
    journey_id: 'check if title is present 10 0',
    locations: privateLocations.map((l) => formatLocation(l)),
    name: 'check if title is present 10 0',
    namespace: 'default_space',
    origin: 'project',
    original_space: 'default-space',
    params: '{"url":"http://localhost:8080"}',
    playwright_options:
      '{"userAgent":"Mozilla/5.0 (iPhone; CPU iPhone OS 11_0 like Mac OS X) AppleWebKit/604.1.38 (KHTML, like Gecko) Version/11.0 Mobile/15A372 Safari/604.1","viewport":{"width":375,"height":667},"deviceScaleFactor":2,"isMobile":true,"hasTouch":true,"headless":true}',
    playwright_text_assertion: '',
    project_id: 'test-project',
    schedule: {
      number: '3',
      unit: 'm',
    },
    screenshots: 'on',
    'service.name': '',
    'source.inline.script': '',
    'source.project.content':
      'UEsDBBQACAAIAAAAIQAAAAAAAAAAAAAAAAAQAAAAYmFzaWMuam91cm5leS50c2WQQU7DQAxF9znFV8QiUUOmXcCCUMQl2NdMnWbKJDMaO6Ilyt0JASQkNv9Z1teTZWNAIqwP5kU4iZGOug863u7uDXsSddbIddCOl0kMX6iPnsVoOAYxryTO1ucwpoGvtUrm+hiSYsLProIoxwp8iWwVM9oUeuTP/9V5k7UhofCscNhj2yx4xN2CzabElOHXWRxsx/YNroU69QwniImFB8Vui5vJzYcKxYRIJ66WTNQL5hL7p1WD9aYi9zQOtgPFGPNqecJ1sCj+tAB6J6erpj4FDcW3qh6TL5u1Mq/8yjn7BFBLBwhGDIWc4QAAAEkBAABQSwECLQMUAAgACAAAACEARgyFnOEAAABJAQAAEAAAAAAAAAAAACAApIEAAAAAYmFzaWMuam91cm5leS50c1BLBQYAAAAAAQABAD4AAAAfAQAAAAA=',
    'ssl.certificate': '',
    'ssl.certificate_authorities': '',
    'ssl.key': '',
    'ssl.key_passphrase': '',
    'ssl.supported_protocols': ['TLSv1.1', 'TLSv1.2', 'TLSv1.3'],
    'ssl.verification_mode': 'full',
    synthetics_args: [],
    tags: [],
    timeout: null,
    type: 'browser',
    'url.port': null,
    urls: '',
    id: '',
    hash: 'lleklrkelkj',
  },
  {
    ...DEFAULT_FIELDS[MonitorTypeEnum.BROWSER],
    __ui: {
      script_source: {
        file_name: '',
        is_generated_script: false,
      },
    },
    config_id: '',
    custom_heartbeat_id: 'check if title is present 10 1-test-project-default-space',
    enabled: true,
    'filter_journeys.match': 'check if title is present 10 1',
    'filter_journeys.tags': [],
    form_monitor_type: 'multistep',
    ignore_https_errors: false,
    journey_id: 'check if title is present 10 1',
    locations: privateLocations.map((l) => formatLocation(l)),
    name: 'check if title is present 10 1',
    namespace: 'default_space',
    origin: 'project',
    original_space: 'default-space',
    params: '{"url":"http://localhost:8080"}',
    playwright_options:
      '{"userAgent":"Mozilla/5.0 (iPhone; CPU iPhone OS 11_0 like Mac OS X) AppleWebKit/604.1.38 (KHTML, like Gecko) Version/11.0 Mobile/15A372 Safari/604.1","viewport":{"width":375,"height":667},"deviceScaleFactor":2,"isMobile":true,"hasTouch":true,"headless":true}',
    playwright_text_assertion: '',
    project_id: 'test-project',
    schedule: {
      number: '3',
      unit: 'm',
    },
    screenshots: 'on',
    'service.name': '',
    'source.inline.script': '',
    'source.project.content':
      'UEsDBBQACAAIAAAAIQAAAAAAAAAAAAAAAAAQAAAAYmFzaWMuam91cm5leS50c2WQQU7DQAxF9znFV8QiUUOmXcCCUMQl2NdMnWbKJDMaO6Ilyt0JASQkNv9Z1teTZWNAIqwP5kU4iZGOug863u7uDXsSddbIddCOl0kMX6iPnsVoOAYxryTO1ucwpoGvtUrm+hiSYsLProIoxwp8iWwVM9oUeuTP/9V5k7UhofCscNhj2yx4xN2CzabElOHXWRxsx/YNroU69QwniImFB8Vui5vJzYcKxYRIJ66WTNQL5hL7p1WD9aYi9zQOtgPFGPNqecJ1sCj+tAB6J6erpj4FDcW3qh6TL5u1Mq/8yjn7BFBLBwhGDIWc4QAAAEkBAABQSwECLQMUAAgACAAAACEARgyFnOEAAABJAQAAEAAAAAAAAAAAACAApIEAAAAAYmFzaWMuam91cm5leS50c1BLBQYAAAAAAQABAD4AAAAfAQAAAAA=',
    'ssl.certificate': '',
    'ssl.certificate_authorities': '',
    'ssl.key': '',
    'ssl.key_passphrase': '',
    'ssl.supported_protocols': ['TLSv1.1', 'TLSv1.2', 'TLSv1.3'],
    'ssl.verification_mode': 'full',
    synthetics_args: [],
    tags: [],
    timeout: null,
    type: 'browser',
    'url.port': null,
    urls: '',
    id: '',
    hash: 'lleklrkelkj',
  },
];

const soData = [
  {
    attributes: formatSecrets({
      ...payloadData[0],
      revision: 1,
    } as any),
    type: 'synthetics-monitor-multi-space',
  },
  {
    attributes: formatSecrets({
      ...payloadData[1],
      revision: 1,
    } as any),
    type: 'synthetics-monitor-multi-space',
  },
];

const soResult = soData.map((so) => ({ id: 'test-id', ...so }));
