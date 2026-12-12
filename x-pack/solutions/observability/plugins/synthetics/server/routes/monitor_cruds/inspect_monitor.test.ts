/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrivateLocationAttributes } from '../../runtime_types/private_locations';
import { buildPackagePolicyLinks, inspectSyntheticsMonitorRoute } from './inspect_monitor';

const makePrivateLocation = (
  overrides: Partial<PrivateLocationAttributes> = {}
): PrivateLocationAttributes => ({
  id: 'loc-1',
  label: 'My Private Location',
  agentPolicyId: 'agent-policy-1',
  isServiceManaged: false,
  ...overrides,
});

const makeMockRepository = (
  references: Array<{ id: string; name: string; type: string }> = []
) => ({
  get: jest.fn().mockResolvedValue({ references }),
});

const mockGetPolicyId = (configId: string, locationId: string) => `${configId}-${locationId}`;

describe('buildPackagePolicyLinks', () => {
  it('returns empty links when monitorId is undefined (new monitor)', async () => {
    const result = await buildPackagePolicyLinks({
      monitorId: undefined,
      monitorPrivateLocations: [{ id: 'loc-1', label: 'Loc 1' }],
      privateLocations: [makePrivateLocation()],
      monitorConfigRepository: makeMockRepository(),
      getPolicyId: mockGetPolicyId,
    });

    expect(result).toEqual({ packagePolicyLinks: [], hasMissingReferences: false });
  });

  it('returns empty links when there are no private locations', async () => {
    const result = await buildPackagePolicyLinks({
      monitorId: 'monitor-1',
      monitorPrivateLocations: [],
      privateLocations: [makePrivateLocation()],
      monitorConfigRepository: makeMockRepository(),
      getPolicyId: mockGetPolicyId,
    });

    expect(result).toEqual({ packagePolicyLinks: [], hasMissingReferences: false });
  });

  it('builds links with references present', async () => {
    const result = await buildPackagePolicyLinks({
      monitorId: 'monitor-1',
      monitorPrivateLocations: [{ id: 'loc-1', label: 'My Location' }],
      privateLocations: [makePrivateLocation({ id: 'loc-1', agentPolicyId: 'ap-1' })],
      monitorConfigRepository: makeMockRepository([
        { id: 'monitor-1-loc-1', name: 'monitor-1-loc-1', type: 'ingest-package-policies' },
      ]),
      getPolicyId: mockGetPolicyId,
    });

    expect(result.hasMissingReferences).toBe(false);
    expect(result.packagePolicyLinks).toEqual([
      {
        locationId: 'loc-1',
        locationLabel: 'My Location',
        agentPolicyId: 'ap-1',
        packagePolicyId: 'monitor-1-loc-1',
      },
    ]);
  });

  it('sets hasMissingReferences and returns no links when references are empty', async () => {
    const result = await buildPackagePolicyLinks({
      monitorId: 'monitor-1',
      monitorPrivateLocations: [{ id: 'loc-1', label: 'My Location' }],
      privateLocations: [makePrivateLocation({ id: 'loc-1', agentPolicyId: 'ap-1' })],
      monitorConfigRepository: makeMockRepository([]),
      getPolicyId: mockGetPolicyId,
    });

    expect(result.hasMissingReferences).toBe(true);
    expect(result.packagePolicyLinks).toHaveLength(0);
  });

  it('handles multiple private locations with partial references', async () => {
    const result = await buildPackagePolicyLinks({
      monitorId: 'monitor-1',
      monitorPrivateLocations: [
        { id: 'loc-1', label: 'Location 1' },
        { id: 'loc-2', label: 'Location 2' },
      ],
      privateLocations: [
        makePrivateLocation({ id: 'loc-1', agentPolicyId: 'ap-1', label: 'Location 1' }),
        makePrivateLocation({ id: 'loc-2', agentPolicyId: 'ap-2', label: 'Location 2' }),
      ],
      monitorConfigRepository: makeMockRepository([
        { id: 'monitor-1-loc-1', name: 'monitor-1-loc-1', type: 'ingest-package-policies' },
      ]),
      getPolicyId: mockGetPolicyId,
    });

    expect(result.hasMissingReferences).toBe(true);
    // Only loc-1 has a reference; loc-2 is missing so it's excluded from links
    expect(result.packagePolicyLinks).toHaveLength(1);
    expect(result.packagePolicyLinks[0]).toEqual({
      locationId: 'loc-1',
      locationLabel: 'Location 1',
      agentPolicyId: 'ap-1',
      packagePolicyId: 'monitor-1-loc-1',
    });
  });

  it('skips locations without a matching private location definition', async () => {
    const result = await buildPackagePolicyLinks({
      monitorId: 'monitor-1',
      monitorPrivateLocations: [
        { id: 'loc-1', label: 'Location 1' },
        { id: 'loc-unknown', label: 'Unknown' },
      ],
      privateLocations: [
        makePrivateLocation({ id: 'loc-1', agentPolicyId: 'ap-1', label: 'Location 1' }),
      ],
      monitorConfigRepository: makeMockRepository([
        { id: 'monitor-1-loc-1', name: 'monitor-1-loc-1', type: 'ingest-package-policies' },
      ]),
      getPolicyId: mockGetPolicyId,
    });

    expect(result.packagePolicyLinks).toHaveLength(1);
    expect(result.packagePolicyLinks[0].locationId).toBe('loc-1');
  });

  it('falls back to locationId when label is empty', async () => {
    const result = await buildPackagePolicyLinks({
      monitorId: 'monitor-1',
      monitorPrivateLocations: [{ id: 'loc-1', label: '' }],
      privateLocations: [makePrivateLocation({ id: 'loc-1', agentPolicyId: 'ap-1' })],
      monitorConfigRepository: makeMockRepository([
        { id: 'monitor-1-loc-1', name: 'monitor-1-loc-1', type: 'ingest-package-policies' },
      ]),
      getPolicyId: mockGetPolicyId,
    });

    expect(result.packagePolicyLinks[0].locationLabel).toBe('loc-1');
  });

  it('handles monitorConfigRepository.get throwing (new monitor not saved yet)', async () => {
    const mockRepo = {
      get: jest.fn().mockRejectedValue(new Error('Not found')),
    };

    const result = await buildPackagePolicyLinks({
      monitorId: 'monitor-1',
      monitorPrivateLocations: [{ id: 'loc-1', label: 'My Location' }],
      privateLocations: [makePrivateLocation({ id: 'loc-1', agentPolicyId: 'ap-1' })],
      monitorConfigRepository: mockRepo,
      getPolicyId: mockGetPolicyId,
    });

    expect(result.hasMissingReferences).toBe(true);
    expect(result.packagePolicyLinks).toHaveLength(0);
  });

  it('handles saved object with no references field', async () => {
    const mockRepo = {
      get: jest.fn().mockResolvedValue({}),
    };

    const result = await buildPackagePolicyLinks({
      monitorId: 'monitor-1',
      monitorPrivateLocations: [{ id: 'loc-1', label: 'My Location' }],
      privateLocations: [makePrivateLocation({ id: 'loc-1', agentPolicyId: 'ap-1' })],
      monitorConfigRepository: mockRepo,
      getPolicyId: mockGetPolicyId,
    });

    expect(result.hasMissingReferences).toBe(true);
    expect(result.packagePolicyLinks).toHaveLength(0);
  });

  it('uses the provided getPolicyId function', async () => {
    const customGetPolicyId = jest.fn(
      (configId: string, locationId: string) => `custom-${configId}--${locationId}`
    );

    const result = await buildPackagePolicyLinks({
      monitorId: 'mon-1',
      monitorPrivateLocations: [{ id: 'loc-1', label: 'Loc' }],
      privateLocations: [makePrivateLocation({ id: 'loc-1', agentPolicyId: 'ap-1' })],
      monitorConfigRepository: makeMockRepository([
        { id: 'custom-mon-1--loc-1', name: 'ref', type: 'ingest-package-policies' },
      ]),
      getPolicyId: customGetPolicyId,
    });

    expect(customGetPolicyId).toHaveBeenCalledWith('mon-1', 'loc-1');
    expect(result.packagePolicyLinks[0].packagePolicyId).toBe('custom-mon-1--loc-1');
    expect(result.hasMissingReferences).toBe(false);
  });
});

describe('inspectSyntheticsMonitorRoute', () => {
  const buildRouteContext = ({
    locations,
    elasticManagedLocationsEnabled,
    canSave = true,
  }: {
    locations: Array<{ id: string; label: string; isServiceManaged: boolean }>;
    elasticManagedLocationsEnabled: boolean;
    canSave?: boolean;
  }) => {
    const inspectMonitor = jest.fn().mockResolvedValue({
      publicConfigs: null,
      privateConfig: null,
    });
    const response = {
      ok: jest.fn((payload) => ({ status: 200, ...payload })),
      badRequest: jest.fn((payload) => ({ status: 400, ...payload })),
      forbidden: jest.fn((payload) => ({ status: 403, ...payload })),
      customError: jest.fn((payload) => payload),
    };

    const routeContext = {
      request: {
        query: {},
        body: {
          type: 'http',
          name: 'test-http-monitor',
          urls: 'https://example.com',
          schedule: { number: '3', unit: 'm' },
          locations,
        },
      },
      spaceId: 'default',
      response,
      savedObjectsClient: {
        find: jest.fn().mockResolvedValue({ saved_objects: [] }),
        get: jest.fn().mockRejectedValue(new Error('not found')),
        createPointInTimeFinder: jest.fn().mockReturnValue({
          async *find() {
            yield { saved_objects: [] };
          },
          close: jest.fn().mockResolvedValue(undefined),
        }),
      },
      server: {
        cloud: { isServerlessEnabled: false },
        logger: { error: jest.fn() },
        coreStart: {
          capabilities: {
            resolveCapabilities: jest.fn().mockResolvedValue({
              uptime: { elasticManagedLocationsEnabled, save: canSave },
            }),
          },
        },
      },
      syntheticsMonitorClient: {
        inspectMonitor,
        privateLocationAPI: { getPolicyId: mockGetPolicyId },
      },
      monitorConfigRepository: makeMockRepository(),
    };

    return { routeContext, inspectMonitor, response };
  };

  it.each([
    { role: 'Read', canSave: false },
    { role: 'minimal_all', canSave: true },
  ])(
    'allows $role users to inspect managed locations without the sub-feature',
    async ({ canSave }) => {
      const { routeContext, inspectMonitor, response } = buildRouteContext({
        locations: [{ id: 'us_east', label: 'US East', isServiceManaged: true }],
        elasticManagedLocationsEnabled: false,
        canSave,
      });

      await inspectSyntheticsMonitorRoute().handler(routeContext as any);

      expect(response.forbidden).not.toHaveBeenCalled();
      expect(response.ok).toHaveBeenCalledTimes(1);
      expect(inspectMonitor).toHaveBeenCalledWith(
        expect.objectContaining({ monitor: expect.objectContaining({ type: 'http' }) }),
        [],
        'default',
        true,
        canSave
      );
    }
  );

  it('allows inspecting a private-location-only monitor without elasticManagedLocationsEnabled', async () => {
    const { routeContext, inspectMonitor, response } = buildRouteContext({
      locations: [{ id: 'priv-1', label: 'Private 1', isServiceManaged: false }],
      elasticManagedLocationsEnabled: false,
    });

    await inspectSyntheticsMonitorRoute().handler(routeContext as any);

    expect(response.forbidden).not.toHaveBeenCalled();
    expect(inspectMonitor).toHaveBeenCalledTimes(1);
    expect(response.ok).toHaveBeenCalledTimes(1);
  });

  it('allows inspecting a service-managed location when elasticManagedLocationsEnabled is true', async () => {
    const { routeContext, inspectMonitor, response } = buildRouteContext({
      locations: [{ id: 'us_east', label: 'US East', isServiceManaged: true }],
      elasticManagedLocationsEnabled: true,
    });

    await inspectSyntheticsMonitorRoute().handler(routeContext as any);

    expect(response.forbidden).not.toHaveBeenCalled();
    expect(inspectMonitor).toHaveBeenCalledTimes(1);
    expect(response.ok).toHaveBeenCalledTimes(1);
  });
});
