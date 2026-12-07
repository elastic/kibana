/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { merge } from 'lodash';

import type { EndpointPrivileges } from '@kbn/security-solution-endpoint-common';
import { TestProviders } from '../../common/mock';
import type { UseMessagesStorage } from '../../common/containers/local_storage/use_messages_storage';
import { useMessagesStorage } from '../../common/containers/local_storage/use_messages_storage';
import { Overview } from '.';
import { useUserPrivileges } from '../../common/components/user_privileges';
import { useFetchIndex } from '../../common/containers/source';
import { useAllTiDataSources } from '../containers/overview_cti_links/use_all_ti_data_sources';
import { mockCtiLinksResponse, mockTiDataSources } from '../components/overview_cti_links/mock';
import { useCtiDashboardLinks } from '../containers/overview_cti_links';
import { useIsExperimentalFeatureEnabled } from '../../common/hooks/use_experimental_features';
import { initialUserPrivilegesState } from '../../common/components/user_privileges/user_privileges_context';

import { mockCasesContract } from '@kbn/cases-plugin/public/mocks';
import { useRiskScore } from '../../entity_analytics/api/hooks/use_risk_score';
import { useAlertsPrivileges } from '../../detections/containers/detection_engine/alerts/use_alerts_privileges';
import { useDataView } from '../../data_view_manager/hooks/use_data_view';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import { DASHBOARDS, OVERVIEW } from '../../app/translations';
import { PageScope } from '../../data_view_manager/constants';

const mockNavigateToApp = jest.fn();
jest.mock('../../common/components/empty_prompt');
jest.mock('../../common/components/link_to', () => ({
  ...jest.requireActual('../../common/components/link_to'),
  useGetSecuritySolutionUrl:
    () =>
    ({ deepLinkId }: { deepLinkId: string }) =>
      `/app/security/${deepLinkId}`,
}));
jest.mock('../../common/lib/kibana', () => {
  const original = jest.requireActual('../../common/lib/kibana');

  return {
    ...original,
    useKibana: () => ({
      services: {
        ...original.useKibana().services,
        application: {
          ...original.useKibana().services.application,
          navigateToApp: mockNavigateToApp,
        },
        cases: {
          ...mockCasesContract(),
        },
      },
    }),
  };
});
jest.mock('../../common/containers/source');
jest.mock('../../common/components/visualization_actions/lens_embeddable');
jest.mock('../../common/containers/use_global_time', () => ({
  useGlobalTime: jest.fn().mockReturnValue({
    from: '2020-07-07T08:20:18.966Z',
    isInitializing: false,
    to: '2020-07-08T08:20:18.966Z',
    setQuery: jest.fn(),
  }),
}));

// Test will fail because we will to need to mock some core services to make the test work
// For now let's forget about SiemSearchBar and QueryBar
jest.mock('../../common/components/search_bar', () => ({
  SiemSearchBar: () => null,
}));
jest.mock('../../common/components/query_bar', () => ({
  QueryBar: () => null,
}));
jest.mock('../../common/components/search_with_data_view', () => ({
  SearchWithDataView: ({ scope }: { scope?: string }) => (
    <div data-test-subj="mockSearchWithDataView" data-scope={scope} />
  ),
}));
jest.mock('../../common/components/user_privileges');
jest.mock('../../detections/containers/detection_engine/alerts/use_alerts_privileges');
jest.mock('../../common/containers/local_storage/use_messages_storage');
jest.mock('../containers/overview_cti_links');
jest.mock('../../common/components/visualization_actions/actions');
jest.mock('../../data_view_manager/hooks/use_data_view');

const useCtiDashboardLinksMock = useCtiDashboardLinks as jest.Mock;
useCtiDashboardLinksMock.mockReturnValue(mockCtiLinksResponse);

jest.mock('../containers/overview_cti_links/use_all_ti_data_sources');
const useAllTiDataSourcesMock = useAllTiDataSources as jest.Mock;
useAllTiDataSourcesMock.mockReturnValue(mockTiDataSources);

jest.mock('../../entity_analytics/api/hooks/use_risk_score');
const useRiskScoreMock = useRiskScore as jest.Mock;
useRiskScoreMock.mockReturnValue({ loading: false, data: [], hasEngineBeenInstalled: false });

jest.mock('../../common/hooks/use_experimental_features');
const useIsExperimentalFeatureEnabledMock = useIsExperimentalFeatureEnabled as jest.Mock;
useIsExperimentalFeatureEnabledMock.mockReturnValue(false);

const defaultAlertsPrivileges = {
  hasAlertsAll: true,
  hasAlertsRead: true,
  hasEncryptionKey: true,
  hasIndexManage: true,
  hasIndexMaintenance: true,
  hasIndexRead: true,
  hasIndexWrite: true,
  hasIndexUpdateDelete: true,
  isAuthenticated: true,
  loading: false,
};

const endpointNoticeMessage = (hasMessageValue: boolean) => {
  return {
    hasMessage: () => hasMessageValue,
    getMessages: () => [],
    addMessage: () => undefined,
    removeMessage: () => undefined,
    clearAllMessages: () => undefined,
  };
};

const mockUseUserPrivileges = useUserPrivileges as jest.Mock;
const mockUseAlertsPrivileges = useAlertsPrivileges as jest.Mock;
const mockUseFetchIndex = useFetchIndex as jest.Mock;
const mockUseMessagesStorage: jest.Mock = useMessagesStorage as jest.Mock<UseMessagesStorage>;

describe('Overview', () => {
  const loadedUserPrivilegesState = (
    endpointOverrides: Partial<EndpointPrivileges> = {}
  ): ReturnType<typeof initialUserPrivilegesState> =>
    merge(initialUserPrivilegesState(), {
      endpointPrivileges: {
        loading: false,
        canAccessFleet: true,
        canAccessEndpointManagement: true,
        ...endpointOverrides,
      },
    });

  beforeEach(() => {
    mockUseUserPrivileges.mockReturnValue(loadedUserPrivilegesState());
    mockUseAlertsPrivileges.mockReturnValue(defaultAlertsPrivileges);
    mockUseFetchIndex.mockReturnValue([
      false,
      {
        indexExists: true,
      },
    ]);
    (useDataView as jest.Mock).mockReturnValue({
      dataView: {
        hasMatchedIndices: jest.fn(),
        matchedIndices: ['index-1'],
      },
      status: 'ready',
    });
  });

  describe('rendering', () => {
    test('it DOES NOT render the Getting started text when an index is available', () => {
      mockUseMessagesStorage.mockImplementation(() => endpointNoticeMessage(false));

      render(
        <TestProviders>
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        </TestProviders>
      );

      expect(mockNavigateToApp).not.toHaveBeenCalled();
    });

    test('it DOES render the Endpoint banner when the endpoint index is NOT available AND storage is NOT set', () => {
      mockUseFetchIndex.mockReturnValue([
        false,
        {
          indexExists: false,
        },
      ]);
      mockUseMessagesStorage.mockImplementation(() => endpointNoticeMessage(false));

      render(
        <TestProviders>
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        </TestProviders>
      );

      expect(screen.getByTestId('endpoint-prompt-banner')).toBeInTheDocument();
    });

    test('it does NOT render the Endpoint banner when the endpoint index is NOT available but storage is set', () => {
      mockUseFetchIndex.mockReturnValue([
        false,
        {
          indexExists: false,
        },
      ]);
      mockUseMessagesStorage.mockImplementation(() => endpointNoticeMessage(true));

      render(
        <TestProviders>
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        </TestProviders>
      );

      expect(screen.queryByTestId('endpoint-prompt-banner')).not.toBeInTheDocument();
    });

    test('it does NOT render the Endpoint banner when the endpoint index is available AND storage is set', () => {
      mockUseMessagesStorage.mockImplementation(() => endpointNoticeMessage(true));

      render(
        <TestProviders>
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        </TestProviders>
      );

      expect(screen.queryByTestId('endpoint-prompt-banner')).not.toBeInTheDocument();
    });

    test('it does NOT render the Endpoint banner when an index IS available but storage is NOT set', () => {
      mockUseMessagesStorage.mockImplementation(() => endpointNoticeMessage(false));

      render(
        <TestProviders>
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        </TestProviders>
      );
      expect(screen.queryByTestId('endpoint-prompt-banner')).not.toBeInTheDocument();
    });

    test('it does NOT render the Endpoint banner when Ingest is NOT available', () => {
      mockUseMessagesStorage.mockImplementation(() => endpointNoticeMessage(true));
      mockUseUserPrivileges.mockReturnValue(loadedUserPrivilegesState({ canAccessFleet: false }));

      render(
        <TestProviders>
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        </TestProviders>
      );

      expect(screen.queryByTestId('endpoint-prompt-banner')).not.toBeInTheDocument();
    });

    describe('when no index is available', () => {
      beforeEach(() => {
        mockUseUserPrivileges.mockReturnValue(loadedUserPrivilegesState({ canAccessFleet: false }));
        mockUseMessagesStorage.mockImplementation(() => endpointNoticeMessage(false));
      });

      it('renders getting started page', () => {
        (useDataView as jest.Mock).mockReturnValue({
          dataView: {
            matchedIndices: [],
          },
          status: 'ready',
        });

        render(
          <TestProviders>
            <MemoryRouter>
              <Overview />
            </MemoryRouter>
          </TestProviders>
        );

        expect(screen.getByTestId('empty-prompt')).toBeInTheDocument();
      });
    });
  });

  describe('header', () => {
    beforeEach(() => {
      mockUseMessagesStorage.mockImplementation(() => endpointNoticeMessage(false));
    });

    const renderOverview = () =>
      render(
        <TestProviders>
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        </TestProviders>
      );

    it('renders the Overview title in the app header', () => {
      renderOverview();

      expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent(OVERVIEW);
    });

    it('renders a back button that points to the Dashboards page', () => {
      renderOverview();

      const backButton = screen.getByTestId(APP_HEADER_TEST_SUBJECTS.back);
      expect(backButton).toHaveAttribute('href', '/app/security/dashboards');
      expect(backButton).toHaveAttribute('aria-label', expect.stringContaining(DASHBOARDS));
    });

    it('renders a documentation item in the app menu that points to the Security documentation', async () => {
      renderOverview();

      await openAppMenuOverflow();

      expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.menuDocumentation)).toHaveAttribute(
        'href',
        'https://www.elastic.co/docs/solutions/security'
      );
    });

    it('passes the default page scope to the search band', () => {
      renderOverview();

      expect(screen.getByTestId('mockSearchWithDataView')).toHaveAttribute(
        'data-scope',
        PageScope.default
      );
    });

    it('renders the search band with the data view picker instead of the global filters strip', () => {
      renderOverview();

      expect(screen.getByTestId('mockSearchWithDataView')).toBeInTheDocument();
      expect(screen.queryByTestId('filters-global-container')).not.toBeInTheDocument();
    });
  });

  describe('header when no index is available', () => {
    it('still renders the header and the back button, but not the search band', () => {
      mockUseMessagesStorage.mockImplementation(() => endpointNoticeMessage(false));
      (useDataView as jest.Mock).mockReturnValue({
        dataView: { matchedIndices: [] },
        status: 'ready',
      });

      render(
        <TestProviders>
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        </TestProviders>
      );

      expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.title)).toHaveTextContent(OVERVIEW);
      expect(screen.getByTestId(APP_HEADER_TEST_SUBJECTS.back)).toBeInTheDocument();
      expect(screen.getByTestId('empty-prompt')).toBeInTheDocument();
      expect(screen.queryByTestId('mockSearchWithDataView')).not.toBeInTheDocument();
    });
  });

  describe('Threat Intel Dashboard Links', () => {
    it('invokes useAllTiDataSourcesMock hook only once', () => {
      mockUseMessagesStorage.mockImplementation(() => endpointNoticeMessage(false));
      useAllTiDataSourcesMock.mockClear();
      render(
        <TestProviders>
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        </TestProviders>
      );
      expect(useAllTiDataSourcesMock).toHaveBeenCalledTimes(1);
    });
  });
});
