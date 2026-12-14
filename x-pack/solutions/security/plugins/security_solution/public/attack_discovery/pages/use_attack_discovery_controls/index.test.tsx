/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, act } from '@testing-library/react';
import { useAttackDiscoveryControls } from '.';
import { useLoadConnectors } from '@kbn/inference-connectors';
import { useAttackDiscovery } from '../use_attack_discovery';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { SETTINGS_TAB_ID } from '../settings_flyout/constants';
import { useSpaceId } from '../../../common/hooks/use_space_id';

const mockConnectors: unknown[] = [
  {
    id: 'test-id',
    name: 'OpenAI connector',
    actionTypeId: '.gen-ai',
  },
];

const mockGetSetting = jest.fn();

jest.mock('react-use/lib/useLocalStorage', () =>
  jest.fn().mockImplementation((key, defaultValue) => {
    if (key.includes('START_LOCAL_STORAGE_KEY')) {
      return ['now-24h', jest.fn()];
    }
    if (key.includes('END_LOCAL_STORAGE_KEY')) {
      return ['now', jest.fn()];
    }
    if (key.includes('CONNECTOR_ID_LOCAL_STORAGE_KEY')) {
      return ['test-id', jest.fn()];
    }
    return [defaultValue || 'test-id', jest.fn()];
  })
);

jest.mock('@kbn/inference-connectors', () => ({
  useLoadConnectors: jest.fn(() => ({
    isFetched: true,
    data: mockConnectors,
  })),
}));

jest.mock('../use_attack_discovery', () => ({
  useAttackDiscovery: jest.fn().mockReturnValue({
    fetchAttackDiscoveries: jest.fn(),
    isLoading: false,
  }),
}));

jest.mock('../../../common/lib/kibana', () => ({
  useKibana: () => ({
    services: {
      uiSettings: {
        get: jest.fn(),
      },
      settings: {
        client: {
          get: (key: string) => mockGetSetting(key),
        },
      },
    },
  }),
}));

jest.mock('@kbn/elastic-assistant', () => ({
  useAssistantContext: () => ({
    http: {},
  }),
  ATTACK_DISCOVERY_STORAGE_KEY: 'attackDiscovery',
  DEFAULT_ASSISTANT_NAMESPACE: 'elasticAssistantDefault',
  DEFAULT_ATTACK_DISCOVERY_MAX_ALERTS: 100,
  END_LOCAL_STORAGE_KEY: 'end',
  FILTERS_LOCAL_STORAGE_KEY: 'filters',
  MAX_ALERTS_LOCAL_STORAGE_KEY: 'maxAlerts',
  QUERY_LOCAL_STORAGE_KEY: 'query',
  START_LOCAL_STORAGE_KEY: 'start',
}));

jest.mock('../../../common/hooks/use_space_id', () => ({
  useSpaceId: jest.fn(),
}));

jest.mock('../../../data_view_manager/hooks/use_data_view', () => ({
  useDataView: () => ({
    dataView: {},
  }),
}));

jest.mock('../../../common/lib/kuery', () => ({
  convertToBuildEsQuery: jest.fn().mockReturnValue([{}, null]),
}));

jest.mock('../../../common/hooks/use_invalid_filter_query', () => ({
  useInvalidFilterQuery: jest.fn(),
}));

jest.mock('../use_get_attack_discovery_generations', () => ({
  useInvalidateGetAttackDiscoveryGenerations: jest.fn().mockReturnValue(jest.fn()),
}));

describe('useAttackDiscoveryControls', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetSetting.mockReset();

    (useLoadConnectors as jest.Mock).mockReturnValue({
      isFetched: true,
      data: mockConnectors,
    });
  });

  it('should return initial state and actions', () => {
    const { result } = renderHook(() => useAttackDiscoveryControls());

    expect(result.current.aiConnectors).toEqual(mockConnectors);
    expect(result.current.connectorId).toBe('test-id');
    expect(result.current.isLoading).toBe(false);
    expect(typeof result.current.onGenerate).toBe('function');
    expect(typeof result.current.openFlyout).toBe('function');
    expect(result.current.settingsFlyout).toBeNull();
  });

  it('should open settings flyout', () => {
    const { result } = renderHook(() => useAttackDiscoveryControls());

    act(() => {
      result.current.openFlyout(SETTINGS_TAB_ID);
    });

    expect(result.current.settingsFlyout).not.toBeNull();
  });

  it('invokes fetchAttackDiscoveries with the expected parameters when onGenerate is called', async () => {
    const fetchAttackDiscoveriesMock = jest.fn();
    (useAttackDiscovery as jest.Mock).mockReturnValue({
      fetchAttackDiscoveries: fetchAttackDiscoveriesMock,
      isLoading: false,
    });

    // Override the localStorage mock to return proper values for this test
    (useLocalStorage as jest.Mock).mockImplementation((key: string) => {
      if (key.includes('start')) {
        return ['now-24h', jest.fn()];
      }
      if (key.includes('end')) {
        return ['now', jest.fn()];
      }
      if (key.includes('connectorId')) {
        return ['test-id', jest.fn()];
      }
      return [undefined, jest.fn()];
    });

    const { result } = renderHook(() => useAttackDiscoveryControls());

    await act(async () => {
      await result.current.onGenerate();
    });

    expect(fetchAttackDiscoveriesMock).toHaveBeenCalledWith({
      end: 'now',
      filter: undefined,
      overrideConnectorId: undefined,
      overrideEnd: undefined,
      overrideFilter: undefined,
      overrideSize: undefined,
      overrideStart: undefined,
      size: 100,
      start: 'now-24h',
    });
  });

  describe('space isolation', () => {
    const getStorageKeys = () =>
      (useLocalStorage as jest.Mock).mock.calls.map(([key]: [string]) => key);

    it('scopes every persisted setting to the current space so other spaces do not see it', () => {
      (useSpaceId as jest.Mock).mockReturnValue('custom-space');

      renderHook(() => useAttackDiscoveryControls());

      const keys = getStorageKeys();
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.every((key: string) => key.endsWith('.custom-space'))).toBe(true);
    });

    it('uses different storage keys in different spaces', () => {
      (useSpaceId as jest.Mock).mockReturnValue('default');
      renderHook(() => useAttackDiscoveryControls());
      const defaultSpaceKeys = getStorageKeys();

      (useLocalStorage as jest.Mock).mockClear();
      (useSpaceId as jest.Mock).mockReturnValue('custom-space');
      renderHook(() => useAttackDiscoveryControls());
      const customSpaceKeys = getStorageKeys();

      expect(customSpaceKeys.filter((key: string) => defaultSpaceKeys.includes(key))).toEqual([]);
    });

    it('uses the default space keys until the space id has resolved', () => {
      (useSpaceId as jest.Mock).mockReturnValue(undefined);

      renderHook(() => useAttackDiscoveryControls());

      expect(getStorageKeys().every((key: string) => key.endsWith('.default'))).toBe(true);
    });

    it('selects the connector saved for the new space when the space id resolves', () => {
      (useSpaceId as jest.Mock).mockReturnValue(undefined);
      (useLocalStorage as jest.Mock).mockImplementation((key: string) => {
        if (key.includes('connectorId')) {
          return [
            key.endsWith('.custom-space') ? 'custom-connector' : 'default-connector',
            jest.fn(),
          ];
        }
        return ['test-id', jest.fn()];
      });
      (useLoadConnectors as jest.Mock).mockReturnValue({
        isFetched: true,
        data: [
          { id: 'default-connector', name: 'A', actionTypeId: '.inference' },
          { id: 'custom-connector', name: 'B', actionTypeId: '.inference' },
        ],
      });

      const { result, rerender } = renderHook(() => useAttackDiscoveryControls());
      expect(result.current.connectorId).toBe('default-connector');

      (useSpaceId as jest.Mock).mockReturnValue('custom-space');
      rerender();

      expect(result.current.connectorId).toBe('custom-connector');
    });
  });

  describe('when multiple connectors are available', () => {
    const multipleConnectors: unknown[] = [
      { id: 'connector-1', name: 'Connector 1', actionTypeId: '.inference' },
      { id: 'connector-2', name: 'Connector 2', actionTypeId: '.inference' },
    ];

    beforeEach(() => {
      (useLoadConnectors as jest.Mock).mockReturnValue({
        isFetched: true,
        data: multipleConnectors,
      });
    });

    it('defaults to the first (highest-priority) connector when none is selected', () => {
      (useLocalStorage as jest.Mock).mockImplementation((key: string) => {
        if (key.includes('connectorId')) {
          return [undefined, jest.fn()];
        }
        return ['test-id', jest.fn()];
      });

      const { result } = renderHook(() => useAttackDiscoveryControls());

      expect(result.current.connectorId).toBe('connector-1');
    });

    it('defaults to the global default connector when no recommended model is listed', () => {
      mockGetSetting.mockReturnValue('connector-2');
      (useLocalStorage as jest.Mock).mockImplementation((key: string) => {
        if (key.includes('connectorId')) {
          return [undefined, jest.fn()];
        }
        return ['test-id', jest.fn()];
      });

      const { result } = renderHook(() => useAttackDiscoveryControls());

      expect(result.current.connectorId).toBe('connector-2');
    });

    it('defaults to the first recommended model, not the global default connector', () => {
      mockGetSetting.mockReturnValue('connector-2');
      (useLoadConnectors as jest.Mock).mockReturnValue({
        isFetched: true,
        data: [
          { ...(multipleConnectors[0] as object), isRecommended: true },
          multipleConnectors[1],
        ],
      });
      (useLocalStorage as jest.Mock).mockImplementation((key: string) => {
        if (key.includes('connectorId')) {
          return [undefined, jest.fn()];
        }
        return ['test-id', jest.fn()];
      });

      const { result } = renderHook(() => useAttackDiscoveryControls());

      expect(result.current.connectorId).toBe('connector-1');
    });

    it('does not override an existing selected connectorId', () => {
      (useLocalStorage as jest.Mock).mockImplementation((key: string) => {
        if (key.includes('connectorId')) {
          return ['connector-2', jest.fn()];
        }
        return ['test-id', jest.fn()];
      });

      const { result } = renderHook(() => useAttackDiscoveryControls());

      expect(result.current.connectorId).toBe('connector-2');
    });
  });
});
