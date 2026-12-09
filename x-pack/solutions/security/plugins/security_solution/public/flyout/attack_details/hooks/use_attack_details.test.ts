/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { AttackDiscoveryAlert } from '@kbn/elastic-assistant-common';
import {
  transformAttackDiscoveryAlertDocumentToApi,
  transformAttackDiscoveryAlertFromApi,
} from '@kbn/elastic-assistant-common';
import { useAttackDetails } from './use_attack_details';

jest.mock('@kbn/elastic-assistant-common', () => {
  const actual = jest.requireActual('@kbn/elastic-assistant-common');
  return {
    ...actual,
    transformAttackDiscoveryAlertDocumentToApi: jest.fn(),
    transformAttackDiscoveryAlertFromApi: jest.fn(),
  };
});

<<<<<<< HEAD:x-pack/solutions/security/plugins/security_solution/public/flyout/attack_details/hooks/use_attack_details.test.ts
jest.mock('../../../data_view_manager/hooks/use_data_view', () => ({
  useDataView: () => ({ dataView: { getRuntimeMappings: () => ({}) } }),
=======
const ATTACKS_DATA_VIEW_PATTERN =
  '.adhoc.alerts-security.attack.discovery.alerts-default,.alerts-security.attack.discovery.alerts-default';

const mockUseDataView = jest.fn();
jest.mock('../../../../data_view_manager/hooks/use_data_view', () => ({
  useDataView: (...args: unknown[]) => mockUseDataView(...args),
}));

const mockUseIsInSecurityApp = jest.fn();
jest.mock('../../../../common/hooks/is_in_security_app', () => ({
  useIsInSecurityApp: () => mockUseIsInSecurityApp(),
>>>>>>> e62b6ba1c496 ([Security Solution] Fix the attack flyout "Copy link to attack" share link (#309317)):x-pack/solutions/security/plugins/security_solution/public/flyout_v2/attack/main/hooks/use_attack_details.test.ts
}));

jest.mock('../../../data_view_manager/hooks/use_browser_fields', () => ({
  useBrowserFields: () => ({}),
}));

jest.mock('../../../timelines/containers/details', () => ({
  useTimelineEventsDetails: jest.fn(),
}));

jest.mock('../../document_details/shared/hooks/use_get_fields_data', () => ({
  useGetFieldsData: () => ({ getFieldsData: () => null }),
}));

const mockTransformDocumentToApi = transformAttackDiscoveryAlertDocumentToApi as jest.Mock;
const mockTransformFromApi = transformAttackDiscoveryAlertFromApi as jest.Mock;
const useTimelineEventsDetails = jest.requireMock('../../../timelines/containers/details')
  .useTimelineEventsDetails as jest.Mock;

const mockRefetch = jest.fn();

const createSearchHit = (source: Record<string, unknown> | undefined, index?: string) =>
  source !== undefined ? { _id: 'attack-1', _index: index, _source: source } : undefined;

describe('useAttackDetails', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseIsInSecurityApp.mockReturnValue(true);
    mockUseDataView.mockReturnValue({
      dataView: {
        getRuntimeMappings: () => ({}),
        getIndexPattern: () => ATTACKS_DATA_VIEW_PATTERN,
      },
      status: 'ready',
    });
    useTimelineEventsDetails.mockReturnValue([false, [], createSearchHit({}), null, mockRefetch]);
    mockTransformDocumentToApi.mockReturnValue({ alert_ids: [], title: 'Test' });
    mockTransformFromApi.mockReturnValue({
      id: 'attack-1',
      title: 'Test',
      alertIds: [],
      connectorId: 'test-connector',
      connectorName: 'Test Connector',
      detailsMarkdown: '# Details',
      generationUuid: 'test-uuid',
      summaryMarkdown: '# Summary',
      timestamp: new Date().toISOString(),
    } as AttackDiscoveryAlert);
  });

  it('returns non-null attackDiscovery when searchHit._source and attackId are present and transform succeeds', () => {
    const searchHit = createSearchHit({ 'kibana.alert.attack_discovery.title': 'Test attack' });
    useTimelineEventsDetails.mockReturnValue([false, [], searchHit, null, mockRefetch]);

    const { result } = renderHook(() =>
      useAttackDetails({ attackId: 'attack-1', indexName: '.alerts-default' })
    );

    expect(result.current.attack).not.toBeNull();
    expect(result.current.attack?.title).toBe('Test');
    expect(mockTransformDocumentToApi).toHaveBeenCalled();
    expect(mockTransformFromApi).toHaveBeenCalled();
  });

  it('passes searchHit._index to transformAttackDiscoveryAlertDocumentToApi so that attack.index is populated', () => {
    const searchHit = createSearchHit(
      { 'kibana.alert.attack_discovery.title': 'Test attack' },
      '.attacks-default'
    );
    useTimelineEventsDetails.mockReturnValue([false, [], searchHit, null, mockRefetch]);

    renderHook(() => useAttackDetails({ attackId: 'attack-1', indexName: '.alerts-default' }));

    expect(mockTransformDocumentToApi).toHaveBeenCalledWith(
      expect.objectContaining({ index: '.attacks-default' })
    );
  });

  it('returns null attackDiscovery when searchHit is undefined', () => {
    useTimelineEventsDetails.mockReturnValue([false, [], undefined, null, mockRefetch]);

    const { result } = renderHook(() =>
      useAttackDetails({ attackId: 'attack-1', indexName: '.alerts-default' })
    );

    expect(result.current.attack).toBeNull();
    expect(mockTransformDocumentToApi).not.toHaveBeenCalled();
  });

  it('returns null attack when searchHit._source is undefined', () => {
    useTimelineEventsDetails.mockReturnValue([
      false,
      [],
      { _id: 'attack-1', _source: undefined },
      null,
      mockRefetch,
    ]);

    const { result } = renderHook(() =>
      useAttackDetails({ attackId: 'attack-1', indexName: '.alerts-default' })
    );

    expect(result.current.attack).toBeNull();
    expect(mockTransformDocumentToApi).not.toHaveBeenCalled();
  });

  it('returns null attack when attackId is empty', () => {
    const searchHit = createSearchHit({ 'kibana.alert.attack_discovery.title': 'Test' });
    useTimelineEventsDetails.mockReturnValue([false, [], searchHit, null, mockRefetch]);

    const { result } = renderHook(() =>
      useAttackDetails({ attackId: '', indexName: '.alerts-default' })
    );

    expect(result.current.attack).toBeNull();
    expect(mockTransformDocumentToApi).not.toHaveBeenCalled();
  });

  it('returns null attack when transform throws', () => {
    const searchHit = createSearchHit({});
    useTimelineEventsDetails.mockReturnValue([false, [], searchHit, null, mockRefetch]);
    mockTransformDocumentToApi.mockImplementation(() => {
      throw new Error('Invalid document');
    });

    const { result } = renderHook(() =>
      useAttackDetails({ attackId: 'attack-1', indexName: '.alerts-default' })
    );

    expect(result.current.attack).toBeNull();
  });
  describe('index used to fetch the attack', () => {
    const CONCRETE_INDEX = '.internal.alerts-security.attack.discovery.alerts-default-000001';

    it('reads a concrete backing index through the attacks data view pattern once it is ready', () => {
      renderHook(() => useAttackDetails({ attackId: 'attack-1', indexName: CONCRETE_INDEX }));

      expect(useTimelineEventsDetails).toHaveBeenLastCalledWith(
        expect.objectContaining({
          eventId: 'attack-1',
          indexName: ATTACKS_DATA_VIEW_PATTERN,
          skip: false,
        })
      );
    });

    it.each(['pristine', 'loading'])(
      'waits for the attacks data view while it is %s, reporting loading instead of a miss',
      (status) => {
        mockUseDataView.mockReturnValue({
          dataView: { getRuntimeMappings: () => ({}), getIndexPattern: () => '' },
          status,
        });
        useTimelineEventsDetails.mockReturnValue([false, [], undefined, null, mockRefetch]);

        const { result } = renderHook(() =>
          useAttackDetails({ attackId: 'attack-1', indexName: CONCRETE_INDEX })
        );

        expect(useTimelineEventsDetails).toHaveBeenLastCalledWith(
          expect.objectContaining({ skip: true })
        );
        expect(result.current.loading).toBe(true);
      }
    );

    it('falls back to the given index outside the Security app, where the data view is never initialized', () => {
      mockUseIsInSecurityApp.mockReturnValue(false);
      mockUseDataView.mockReturnValue({
        dataView: { getRuntimeMappings: () => ({}), getIndexPattern: () => '' },
        status: 'pristine',
      });

      renderHook(() => useAttackDetails({ attackId: 'attack-1', indexName: CONCRETE_INDEX }));

      expect(useTimelineEventsDetails).toHaveBeenLastCalledWith(
        expect.objectContaining({ indexName: CONCRETE_INDEX, skip: false })
      );
    });

    it('falls back to the given index when the attacks data view failed to load', () => {
      mockUseDataView.mockReturnValue({
        dataView: { getRuntimeMappings: () => ({}), getIndexPattern: () => '' },
        status: 'error',
      });

      renderHook(() => useAttackDetails({ attackId: 'attack-1', indexName: CONCRETE_INDEX }));

      expect(useTimelineEventsDetails).toHaveBeenLastCalledWith(
        expect.objectContaining({ indexName: CONCRETE_INDEX, skip: false })
      );
    });

    it('falls back to the given index when the attacks data view has no index pattern', () => {
      mockUseDataView.mockReturnValue({
        dataView: { getRuntimeMappings: () => ({}), getIndexPattern: () => '' },
        status: 'ready',
      });

      renderHook(() => useAttackDetails({ attackId: 'attack-1', indexName: CONCRETE_INDEX }));

      expect(useTimelineEventsDetails).toHaveBeenLastCalledWith(
        expect.objectContaining({ indexName: CONCRETE_INDEX })
      );
    });

    it('fetches through the data view pattern once the data view becomes ready', () => {
      mockUseDataView.mockReturnValue({
        dataView: { getRuntimeMappings: () => ({}), getIndexPattern: () => '' },
        status: 'pristine',
      });
      const { rerender } = renderHook(() =>
        useAttackDetails({ attackId: 'attack-1', indexName: CONCRETE_INDEX })
      );
      expect(useTimelineEventsDetails).toHaveBeenLastCalledWith(
        expect.objectContaining({ skip: true })
      );

      mockUseDataView.mockReturnValue({
        dataView: {
          getRuntimeMappings: () => ({}),
          getIndexPattern: () => ATTACKS_DATA_VIEW_PATTERN,
        },
        status: 'ready',
      });
      rerender();

      expect(useTimelineEventsDetails).toHaveBeenLastCalledWith(
        expect.objectContaining({ indexName: ATTACKS_DATA_VIEW_PATTERN, skip: false })
      );
    });
  });
});
