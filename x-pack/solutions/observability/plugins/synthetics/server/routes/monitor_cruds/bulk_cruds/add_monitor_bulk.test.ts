/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { syncNewMonitorBulk } from './add_monitor_bulk';
import { PACKAGE_POLICY_SAVED_OBJECT_TYPE } from '@kbn/fleet-plugin/common';
import { ConfigKey } from '../../../../common/runtime_types';

jest.mock('@kbn/fleet-plugin/server/services/package_policy', () => ({
  getPackagePolicySavedObjectType: jest.fn().mockResolvedValue('fleet-package-policies'),
}));

jest.mock('uuid', () => ({
  v4: jest.fn(() => 'mock-uuid'),
}));

jest.mock('../../telemetry/monitor_upgrade_sender', () => ({
  formatTelemetryEvent: jest.fn(),
  sendTelemetryEvents: jest.fn(),
}));

describe('syncNewMonitorBulk', () => {
  const mockMonitorConfigRepository = {
    createBulk: jest.fn(),
    get: jest.fn(),
  };

  const mockSyntheticsMonitorClient = {
    addMonitors: jest.fn(),
  };

  const mockRouteContext = {
    server: {
      logger: { error: jest.fn() },
      telemetry: {},
    },
    syntheticsMonitorClient: mockSyntheticsMonitorClient,
    monitorConfigRepository: mockMonitorConfigRepository,
    request: { query: {} },
    spaceId: 'default',
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    let idCounter = 0;
    jest.requireMock('uuid').v4.mockImplementation(() => `monitor-${++idCounter}`);
  });

  describe('package policy references', () => {
    it('should pass references inline via createBulk for private locations', async () => {
      const normalizedMonitors = [
        {
          name: 'Monitor 1',
          [ConfigKey.NAMESPACE]: 'default',
          [ConfigKey.LOCATIONS]: [
            { id: 'loc-1', isServiceManaged: false },
            { id: 'loc-2', isServiceManaged: false },
          ],
        },
        {
          name: 'Monitor 2',
          [ConfigKey.NAMESPACE]: 'default',
          [ConfigKey.LOCATIONS]: [{ id: 'loc-1', isServiceManaged: false }],
        },
      ] as any;

      mockMonitorConfigRepository.createBulk.mockResolvedValue([
        { id: 'monitor-1', attributes: { name: 'Monitor 1' } },
        { id: 'monitor-2', attributes: { name: 'Monitor 2' } },
      ]);
      mockSyntheticsMonitorClient.addMonitors.mockResolvedValue([{ created: [], failed: [] }, []]);

      await syncNewMonitorBulk({
        routeContext: mockRouteContext,
        normalizedMonitors,
        privateLocations: [],
        spaceId: 'default',
      });

      expect(mockMonitorConfigRepository.createBulk).toHaveBeenCalledWith(
        expect.objectContaining({
          monitors: expect.arrayContaining([
            expect.objectContaining({
              id: 'monitor-1',
              references: [
                {
                  id: 'monitor-1-loc-1',
                  name: 'monitor-1-loc-1',
                  type: PACKAGE_POLICY_SAVED_OBJECT_TYPE,
                },
                {
                  id: 'monitor-1-loc-2',
                  name: 'monitor-1-loc-2',
                  type: PACKAGE_POLICY_SAVED_OBJECT_TYPE,
                },
              ],
            }),
            expect.objectContaining({
              id: 'monitor-2',
              references: [
                {
                  id: 'monitor-2-loc-1',
                  name: 'monitor-2-loc-1',
                  type: PACKAGE_POLICY_SAVED_OBJECT_TYPE,
                },
              ],
            }),
          ]),
        })
      );
    });

    it('should not pass references when monitors have no private locations', async () => {
      const normalizedMonitors = [
        {
          name: 'Monitor 1',
          [ConfigKey.NAMESPACE]: 'default',
          [ConfigKey.LOCATIONS]: [{ id: 'loc-1', isServiceManaged: true }],
        },
      ] as any;

      mockMonitorConfigRepository.createBulk.mockResolvedValue([
        { id: 'monitor-1', attributes: { name: 'Monitor 1' } },
      ]);
      mockSyntheticsMonitorClient.addMonitors.mockResolvedValue([{ created: [], failed: [] }, []]);

      await syncNewMonitorBulk({
        routeContext: mockRouteContext,
        normalizedMonitors,
        privateLocations: [],
        spaceId: 'default',
      });

      expect(mockMonitorConfigRepository.createBulk).toHaveBeenCalledWith(
        expect.objectContaining({
          monitors: expect.arrayContaining([
            expect.not.objectContaining({ references: expect.anything() }),
          ]),
        })
      );
    });
  });

  it('hydrates the default monitor namespace from the request space before bulk persistence', async () => {
    mockRouteContext.spaceId = 'marketing';
    const normalizedMonitors = [
      {
        name: 'Marketing monitor',
        [ConfigKey.NAMESPACE]: 'default',
        [ConfigKey.LOCATIONS]: [{ id: 'public-location', isServiceManaged: true }],
      },
    ] as any;
    mockMonitorConfigRepository.createBulk.mockResolvedValue([
      { id: 'monitor-1', attributes: { name: 'Marketing monitor' } },
    ]);
    mockSyntheticsMonitorClient.addMonitors.mockResolvedValue([{ created: [], failed: [] }, []]);

    await syncNewMonitorBulk({
      routeContext: mockRouteContext,
      normalizedMonitors,
      privateLocations: [],
      spaceId: 'marketing',
      hydrateNamespace: true,
    });

    expect(mockMonitorConfigRepository.createBulk).toHaveBeenCalledWith(
      expect.objectContaining({
        monitors: [
          expect.objectContaining({
            monitor: expect.objectContaining({ [ConfigKey.NAMESPACE]: 'marketing' }),
          }),
        ],
      })
    );
    expect(mockSyntheticsMonitorClient.addMonitors).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          monitor: expect.objectContaining({ [ConfigKey.NAMESPACE]: 'marketing' }),
        }),
      ],
      [],
      'marketing',
      undefined
    );
  });

  it('keeps an explicit "default" namespace per monitor and derives it from the space for the rest', async () => {
    mockRouteContext.spaceId = 'marketing';
    const normalizedMonitors = [
      {
        name: 'Explicit default',
        [ConfigKey.NAMESPACE]: 'default',
        [ConfigKey.LOCATIONS]: [{ id: 'public-location', isServiceManaged: true }],
      },
      {
        name: 'Omitted namespace',
        [ConfigKey.NAMESPACE]: 'default',
        [ConfigKey.LOCATIONS]: [{ id: 'public-location', isServiceManaged: true }],
      },
      {
        name: 'Custom namespace',
        [ConfigKey.NAMESPACE]: 'custom_ns',
        [ConfigKey.LOCATIONS]: [{ id: 'public-location', isServiceManaged: true }],
      },
    ] as any;
    mockMonitorConfigRepository.createBulk.mockResolvedValue([]);
    mockSyntheticsMonitorClient.addMonitors.mockResolvedValue([{ created: [], failed: [] }, []]);

    await syncNewMonitorBulk({
      routeContext: mockRouteContext,
      normalizedMonitors,
      privateLocations: [],
      spaceId: 'marketing',
      hydrateNamespace: true,
      explicitNamespaces: [true, false, true],
    });

    const { monitors } = mockMonitorConfigRepository.createBulk.mock.calls[0][0];
    expect(monitors.map(({ monitor }: any) => monitor[ConfigKey.NAMESPACE])).toEqual([
      'default',
      'marketing',
      'custom_ns',
    ]);
  });

  it('preserves an explicitly normalized project namespace without public-route hydration', async () => {
    mockRouteContext.spaceId = 'marketing';
    const normalizedMonitors = [
      {
        name: 'Project monitor',
        [ConfigKey.NAMESPACE]: 'default',
        [ConfigKey.LOCATIONS]: [{ id: 'public-location', isServiceManaged: true }],
      },
    ] as any;
    mockMonitorConfigRepository.createBulk.mockResolvedValue([
      { id: 'monitor-1', attributes: { name: 'Project monitor' } },
    ]);
    mockSyntheticsMonitorClient.addMonitors.mockResolvedValue([{ created: [], failed: [] }, []]);

    await syncNewMonitorBulk({
      routeContext: mockRouteContext,
      normalizedMonitors,
      privateLocations: [],
      spaceId: 'marketing',
    });

    expect(mockMonitorConfigRepository.createBulk).toHaveBeenCalledWith(
      expect.objectContaining({
        monitors: [
          expect.objectContaining({
            monitor: expect.objectContaining({ [ConfigKey.NAMESPACE]: 'default' }),
          }),
        ],
      })
    );
  });

  it('synchronizes only monitors whose Saved Objects were created successfully', async () => {
    mockRouteContext.spaceId = 'default';
    const normalizedMonitors = [
      {
        name: 'Created monitor',
        [ConfigKey.NAMESPACE]: 'default',
        [ConfigKey.LOCATIONS]: [{ id: 'public-location', isServiceManaged: true }],
      },
      {
        name: 'Rejected monitor',
        [ConfigKey.NAMESPACE]: 'default',
        [ConfigKey.LOCATIONS]: [{ id: 'public-location', isServiceManaged: true }],
      },
    ] as any;
    mockMonitorConfigRepository.createBulk.mockResolvedValue([
      { id: 'monitor-1', attributes: { [ConfigKey.CONFIG_ID]: 'monitor-1' } },
      {
        id: 'monitor-2',
        error: { statusCode: 409, error: 'Conflict', message: 'Monitor already exists' },
      },
    ]);
    mockSyntheticsMonitorClient.addMonitors.mockResolvedValue([{ created: [], failed: [] }, []]);

    const result = await syncNewMonitorBulk({
      routeContext: mockRouteContext,
      normalizedMonitors,
      privateLocations: [],
      spaceId: 'default',
    });

    expect(mockSyntheticsMonitorClient.addMonitors).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          id: 'monitor-1',
          monitor: expect.objectContaining({ [ConfigKey.CONFIG_ID]: 'monitor-1' }),
        }),
      ],
      [],
      'default',
      undefined
    );
    expect(result.newMonitors).toHaveLength(2);
  });

  it('retains the input ordering when a private-location synchronization fails', async () => {
    mockRouteContext.spaceId = 'default';
    const normalizedMonitors = [
      {
        name: 'Monitor 1',
        [ConfigKey.NAMESPACE]: 'default',
        [ConfigKey.LOCATIONS]: [{ id: 'loc-1', isServiceManaged: false }],
      },
      {
        name: 'Monitor 2',
        [ConfigKey.NAMESPACE]: 'default',
        [ConfigKey.LOCATIONS]: [{ id: 'loc-2', isServiceManaged: false }],
      },
    ] as any;
    mockMonitorConfigRepository.createBulk.mockResolvedValue([
      { id: 'monitor-1', attributes: { [ConfigKey.CONFIG_ID]: 'monitor-1' } },
      { id: 'monitor-2', attributes: { [ConfigKey.CONFIG_ID]: 'monitor-2' } },
    ]);
    mockMonitorConfigRepository.get.mockResolvedValue(undefined);
    mockSyntheticsMonitorClient.addMonitors.mockResolvedValue([
      {
        failed: [
          {
            packagePolicy: {
              inputs: [
                {
                  enabled: true,
                  streams: [{ vars: { [ConfigKey.CONFIG_ID]: { value: 'monitor-1' } } }],
                },
              ],
            },
            error: new Error('private location failed'),
          },
        ],
      },
      [],
    ]);

    const result = await syncNewMonitorBulk({
      routeContext: mockRouteContext,
      normalizedMonitors,
      privateLocations: [],
      spaceId: 'default',
    });

    expect(result.newMonitors).toEqual([
      { id: 'monitor-1', attributes: { [ConfigKey.CONFIG_ID]: 'monitor-1' } },
      { id: 'monitor-2', attributes: { [ConfigKey.CONFIG_ID]: 'monitor-2' } },
    ]);
    expect(result.failedMonitors).toEqual([
      expect.objectContaining({ monitor: expect.objectContaining({ id: 'monitor-1' }) }),
    ]);
  });

  it('does not roll back monitors when Fleet reports an existing package policy conflict', async () => {
    const normalizedMonitors = [
      {
        name: 'Monitor with an existing policy',
        [ConfigKey.NAMESPACE]: 'default',
        [ConfigKey.LOCATIONS]: [{ id: 'loc-1', isServiceManaged: false }],
      },
    ] as any;
    mockMonitorConfigRepository.createBulk.mockResolvedValue([
      { id: 'monitor-1', attributes: { [ConfigKey.CONFIG_ID]: 'monitor-1' } },
    ]);
    mockSyntheticsMonitorClient.addMonitors.mockResolvedValue([
      {
        failed: [
          {
            packagePolicy: {
              inputs: [
                {
                  enabled: true,
                  streams: [{ vars: { [ConfigKey.CONFIG_ID]: { value: 'monitor-1' } } }],
                },
              ],
            },
            error: { statusCode: 409, error: 'Conflict', message: 'Policy already exists' },
          },
        ],
      },
      [],
    ]);

    const result = await syncNewMonitorBulk({
      routeContext: mockRouteContext,
      normalizedMonitors,
      privateLocations: [],
      spaceId: 'default',
    });

    expect(result.failedMonitors).toEqual([]);
    expect(mockMonitorConfigRepository.get).not.toHaveBeenCalled();
  });
});
