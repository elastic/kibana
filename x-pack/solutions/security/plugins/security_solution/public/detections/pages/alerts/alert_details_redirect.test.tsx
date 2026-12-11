/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { Router } from '@kbn/shared-ux-router';
import { AlertDetailsRedirect } from './alert_details_redirect';
import { TestProviders } from '../../../common/mock';
import { ALERT_DETAILS_REDIRECT_PATH, ALERTS_PATH } from '../../../../common/constants';
import { mockHistory } from '../../../common/utils/route/mocks';
import { encodeFlyoutV2UrlParam } from '../../../flyout_v2/shared/url_state/flyout_v2_url_param';

jest.mock('../../../common/lib/kibana');

const mockUseSpaceId = jest.fn<string | undefined, []>();
jest.mock('../../../common/hooks/use_space_id', () => ({
  useSpaceId: () => mockUseSpaceId(),
}));

const testAlertId = 'test-alert-id';
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({
    alertId: testAlertId,
  }),
}));

const testIndex = '.someTestIndex';
const testTimestamp = '2023-04-20T12:00:00.000Z';
const mockPathname = `${ALERT_DETAILS_REDIRECT_PATH}/${testAlertId}`;

const renderRedirect = (search: string) => {
  const historyMock = {
    ...mockHistory,
    location: {
      hash: '',
      pathname: mockPathname,
      search,
      state: '',
    },
  };
  render(
    <TestProviders>
      <Router history={historyMock}>
        <AlertDetailsRedirect />
      </Router>
    </TestProviders>
  );
  return historyMock;
};

describe('AlertDetailsRedirect', () => {
  beforeEach(() => {
    mockUseSpaceId.mockReturnValue('default');
  });

  afterEach(() => {
    mockHistory.replace.mockClear();
  });

  describe('with only index query parameter set', () => {
    it('redirects to the expected path with the default global timestamp settings', () => {
      const testSearch = `?index=${testIndex}`;
      const historyMock = {
        ...mockHistory,
        location: {
          hash: '',
          pathname: mockPathname,
          search: testSearch,
          state: '',
        },
      };
      render(
        <TestProviders>
          <Router history={historyMock}>
            <AlertDetailsRedirect />
          </Router>
        </TestProviders>
      );

      const expectedSearchParam = new URLSearchParams({
        query: "(language:kuery,query:'_id: test-alert-id')",
        timerange:
          "(global:(linkTo:!(timeline),timerange:(from:'2020-07-07T08:20:18.966Z',kind:absolute,to:'2020-07-08T08:25:18.966Z')),timeline:(linkTo:!(global),timerange:(from:'2020-07-07T08:20:18.966Z',fromStr:now/d,kind:relative,to:'2020-07-08T08:20:18.966Z',toStr:now/d)))",
        pageFilters:
          '!((display_settings:(hide_action_bar:!f),exclude:!f,exists_selected:!f,field_name:kibana.alert.workflow_status,selected_options:!(),title:Status))',
        flyoutV2: encodeFlyoutV2UrlParam([
          { kind: 'document', documentId: testAlertId, indexName: testIndex },
        ]),
      });

      expect(historyMock.replace).toHaveBeenCalledWith({
        hash: '',
        pathname: ALERTS_PATH,
        search: `?${expectedSearchParam.toString()}`,
        state: undefined,
      });
    });
  });

  describe('with no query parameters set', () => {
    it('redirects to the expected path with the proper default alerts index and default global timestamp setting', () => {
      const historyMock = {
        ...mockHistory,
        location: {
          hash: '',
          pathname: mockPathname,
          search: '',
          state: '',
        },
      };
      render(
        <TestProviders>
          <Router history={historyMock}>
            <AlertDetailsRedirect />
          </Router>
        </TestProviders>
      );

      const expectedSearchParam = new URLSearchParams({
        query: "(language:kuery,query:'_id: test-alert-id')",
        timerange:
          "(global:(linkTo:!(timeline),timerange:(from:'2020-07-07T08:20:18.966Z',kind:absolute,to:'2020-07-08T08:25:18.966Z')),timeline:(linkTo:!(global),timerange:(from:'2020-07-07T08:20:18.966Z',fromStr:now/d,kind:relative,to:'2020-07-08T08:20:18.966Z',toStr:now/d)))",
        pageFilters:
          '!((display_settings:(hide_action_bar:!f),exclude:!f,exists_selected:!f,field_name:kibana.alert.workflow_status,selected_options:!(),title:Status))',
        flyoutV2: encodeFlyoutV2UrlParam([
          {
            kind: 'document',
            documentId: testAlertId,
            indexName: '.alerts-security.alerts-default',
          },
        ]),
      });

      expect(historyMock.replace).toHaveBeenCalledWith({
        hash: '',
        pathname: ALERTS_PATH,
        search: `?${expectedSearchParam.toString()}`,
        state: undefined,
      });
    });

    it('falls back to the alerts alias of the current space', () => {
      mockUseSpaceId.mockReturnValue('myspace');
      const historyMock = renderRedirect('');

      const [[callArg]] = (historyMock.replace as jest.Mock).mock.calls;
      const search = new URLSearchParams(callArg.search);
      expect(search.get('flyoutV2')).toBe(
        encodeFlyoutV2UrlParam([
          {
            kind: 'document',
            documentId: testAlertId,
            indexName: '.alerts-security.alerts-myspace',
          },
        ])
      );
    });

    it('does not redirect before the current space is known', () => {
      mockUseSpaceId.mockReturnValue(undefined);
      const historyMock = renderRedirect('');

      expect(historyMock.replace).not.toHaveBeenCalled();
    });
  });

  describe('with index and timestamp query parameters set', () => {
    it('emits flyoutV2 param (not legacy flyout) with index and timestamp set', () => {
      const testSearch = `?index=${testIndex}&timestamp=${testTimestamp}`;
      const historyMock = {
        ...mockHistory,
        location: {
          hash: '',
          pathname: mockPathname,
          search: testSearch,
          state: '',
        },
      };
      render(
        <TestProviders>
          <Router history={historyMock}>
            <AlertDetailsRedirect />
          </Router>
        </TestProviders>
      );

      const expectedFlyoutV2 = encodeFlyoutV2UrlParam([
        { kind: 'document', documentId: testAlertId, indexName: testIndex },
      ]);
      const expectedSearch = new URLSearchParams({
        query: "(language:kuery,query:'_id: test-alert-id')",
        timerange:
          "(global:(linkTo:!(timeline),timerange:(from:'2023-04-20T12:00:00.000Z',kind:absolute,to:'2023-04-20T12:05:00.000Z')),timeline:(linkTo:!(global),timerange:(from:'2020-07-07T08:20:18.966Z',fromStr:now/d,kind:relative,to:'2020-07-08T08:20:18.966Z',toStr:now/d)))",
        pageFilters:
          '!((display_settings:(hide_action_bar:!f),exclude:!f,exists_selected:!f,field_name:kibana.alert.workflow_status,selected_options:!(),title:Status))',
        flyoutV2: expectedFlyoutV2,
      });

      expect(historyMock.replace).toHaveBeenCalledWith({
        hash: '',
        pathname: ALERTS_PATH,
        search: `?${expectedSearch.toString()}`,
        state: undefined,
      });
    });

    it('does not emit legacy flyout param', () => {
      const historyMock = {
        ...mockHistory,
        location: {
          hash: '',
          pathname: mockPathname,
          search: `?index=${testIndex}&timestamp=${testTimestamp}`,
          state: '',
        },
      };
      render(
        <TestProviders>
          <Router history={historyMock}>
            <AlertDetailsRedirect />
          </Router>
        </TestProviders>
      );

      const [[callArg]] = (historyMock.replace as jest.Mock).mock.calls;
      expect(callArg.search).not.toContain('flyout=');
      expect(callArg.search).toContain('flyoutV2=');
    });

    it('uses the index query parameter without waiting for the current space', () => {
      mockUseSpaceId.mockReturnValue(undefined);
      const historyMock = renderRedirect(`?index=${testIndex}&timestamp=${testTimestamp}`);

      const [[callArg]] = (historyMock.replace as jest.Mock).mock.calls;
      const search = new URLSearchParams(callArg.search);
      expect(search.get('flyoutV2')).toBe(
        encodeFlyoutV2UrlParam([
          { kind: 'document', documentId: testAlertId, indexName: testIndex },
        ])
      );
    });

    it('preserves existing flyoutV2 param from the URL', () => {
      const existingFlyoutV2 = encodeFlyoutV2UrlParam([
        { kind: 'document', documentId: 'existing-id', indexName: '.existing-index' },
      ]);
      const historyMock = {
        ...mockHistory,
        location: {
          hash: '',
          pathname: mockPathname,
          search: `?index=${testIndex}&timestamp=${testTimestamp}&flyoutV2=${encodeURIComponent(
            existingFlyoutV2
          )}`,
          state: '',
        },
      };
      render(
        <TestProviders>
          <Router history={historyMock}>
            <AlertDetailsRedirect />
          </Router>
        </TestProviders>
      );

      const [[callArg]] = (historyMock.replace as jest.Mock).mock.calls;
      const search = new URLSearchParams(callArg.search);
      expect(search.get('flyoutV2')).toBe(existingFlyoutV2);
    });
  });
});
