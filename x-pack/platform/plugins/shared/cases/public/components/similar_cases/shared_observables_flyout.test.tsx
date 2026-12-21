/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForEuiPopoverOpen } from '@elastic/eui/es/test/rtl';

import { OBSERVABLE_TYPE_HOSTNAME, OBSERVABLE_TYPE_IPV4 } from '../../../common/constants';
import { buildIncludesIgnoringCase } from '../../../common/observables/includes_ignoring_case';
import type { FindObservablesRequest } from '../../../common/types/api';
import type { SimilarCaseUI } from '../../../common/ui/types';
import { renderWithTestingProviders } from '../../common/mock';
import { useCaseViewNavigation } from '../../common/navigation/hooks';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { mockCase } from '../../containers/mock';
import { useFindCaseObservables } from '../../containers/use_find_case_observables';
import { useCaseConfigureResponse } from '../configure_cases/__mock__';
import { SharedObservablesFlyout } from './shared_observables_flyout';
import type { SharedObservable } from './use_shared_observables_list';
import * as sharedObservablesList from './use_shared_observables_list';

jest.mock('../../containers/configure/use_get_case_configuration');
jest.mock('../../containers/use_find_case_observables');
jest.mock('../../common/navigation/hooks');
// EuiCopy calls this helper from EUI's own services (the test-env build in Jest), so mocking
// `@elastic/eui` would not reach it.
jest.mock('@elastic/eui/test-env/services/copy/copy_to_clipboard', () => ({
  copyToClipboard: jest.fn(() => true),
}));

const { copyToClipboard: copyToClipboardMock } = jest.requireMock<{
  copyToClipboard: jest.Mock;
}>('@elastic/eui/test-env/services/copy/copy_to_clipboard');
const useGetCaseConfigurationMock = useGetCaseConfiguration as jest.Mock;
const useFindCaseObservablesMock = useFindCaseObservables as jest.Mock;
const useCaseViewNavigationMock = useCaseViewNavigation as jest.Mock;

const TEST_SUBJ = 'similar-cases-shared-observables-flyout';

const ip = (value: string): SharedObservable => ({
  typeKey: OBSERVABLE_TYPE_IPV4.key,
  typeLabel: OBSERVABLE_TYPE_IPV4.label,
  value,
});

const host = (value: string): SharedObservable => ({
  typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
  typeLabel: OBSERVABLE_TYPE_HOSTNAME.label,
  value,
});

const ips = (count: number) => Array.from({ length: count }, (_, index) => ip(`10.0.0.${index}`));

/** The similar cases response lists at most 50 shared observables and counts them all. */
const similarCase = (shared: SharedObservable[]): SimilarCaseUI => ({
  ...mockCase,
  id: 'similar-case-id',
  title: 'Beaconing to acme-cdn.net from finance hosts',
  similarities: { observables: shared.slice(0, 50), totalObservables: shared.length },
});

/**
 * Answers the list route's requests from `shared`: filtered by type and by part of the value,
 * ignoring case, a page at a time after the cursor.
 */
const serve = (shared: SharedObservable[]) => {
  useFindCaseObservablesMock.mockImplementation(
    ({ params }: { params: FindObservablesRequest }) => {
      const { typeKeys, search, cursor, perPage = 20 } = params;
      const includesSearch = search != null ? buildIncludesIgnoringCase(search) : undefined;
      const matches = shared.filter(
        ({ typeKey, value }) =>
          (typeKeys == null || typeKeys.includes(typeKey)) &&
          (includesSearch == null || includesSearch(value))
      );
      const start = cursor != null ? Number(cursor) : 0;
      const end = start + perPage;

      return {
        data: {
          observables: matches.slice(start, end).map(({ typeKey, value }) => ({
            id: `${typeKey}:${value}`,
            typeKey,
            value,
            description: null,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: null,
          })),
          total: matches.length,
          cursor: end < matches.length ? String(end) : null,
        },
        isInitialLoading: false,
        isFetching: false,
        isError: false,
        isPreviousData: false,
      };
    }
  );
};

const lastParams = (): FindObservablesRequest =>
  useFindCaseObservablesMock.mock.calls.at(-1)[0].params;

const rowValues = () =>
  within(screen.getByTestId(`${TEST_SUBJ}-table`))
    .queryAllByTestId(new RegExp(`^${TEST_SUBJ}-row-`))
    .map((row) => row.getAttribute('data-test-subj')?.replace(`${TEST_SUBJ}-row-`, ''));

describe('SharedObservablesFlyout', () => {
  const onClose = jest.fn();
  const navigateToCaseView = jest.fn();

  const renderFlyout = (shared: SharedObservable[]) => {
    serve(shared);

    return renderWithTestingProviders(
      <SharedObservablesFlyout
        sourceCaseId="source-case-id"
        similarCase={similarCase(shared)}
        onClose={onClose}
      />
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    useGetCaseConfigurationMock.mockReturnValue(useCaseConfigureResponse);
    useCaseViewNavigationMock.mockReturnValue({
      getCaseViewUrl: jest.fn().mockReturnValue('/app/security/cases/similar-case-id'),
      navigateToCaseView,
    });
  });

  it('names the similar case and how many observables it shares', () => {
    renderFlyout(ips(60));

    // EUI's Jest build stubs the flyout without its aria-labelledby, so the dialog's name, its
    // title, is checked in the browser.
    expect(
      screen.getByRole('heading', { level: 2, name: 'Shared observables' })
    ).toBeInTheDocument();
    expect(screen.getByTestId(`${TEST_SUBJ}-subtitle`)).toHaveTextContent(
      '60 observables shared with Beaconing to acme-cdn.net from finance hosts'
    );
  });

  it('requests the observables of the similar case that the source case also holds', () => {
    renderFlyout([ip('10.0.0.8')]);

    expect(useFindCaseObservablesMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        caseId: 'similar-case-id',
        params: expect.objectContaining({ inCommonWithCaseId: 'source-case-id' }),
      })
    );
  });

  it('lists each shared observable with its type and value', () => {
    renderFlyout([ip('10.0.0.8'), host('ws-1')]);

    expect(rowValues()).toEqual(['IPv4:10.0.0.8', 'Host name:ws-1']);
    expect(screen.getByTestId(`${TEST_SUBJ}-row-Host name:ws-1`)).toHaveTextContent('Host name');
  });

  it('pages past the 50 shared observables the similar cases response lists, with no note', async () => {
    renderFlyout(ips(60));

    expect(rowValues()).toHaveLength(25);

    await userEvent.click(screen.getByTestId('cases-observables-table-next-page'));
    await userEvent.click(screen.getByTestId('cases-observables-table-next-page'));

    expect(lastParams().cursor).toBe('50');
    expect(rowValues()).toEqual(
      ips(60)
        .slice(50)
        .map(({ value }) => `IPv4:${value}`)
    );
    expect(screen.queryByText(/Only the first/)).not.toBeInTheDocument();
  });

  describe('search', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('searches anywhere in the values once typing pauses', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      renderFlyout([host('ws-1'), host('ws-12'), host('srv-ws-1'), host('srv-2')]);

      await user.type(screen.getByTestId(`${TEST_SUBJ}-search`), 'WS-1');
      act(() => {
        jest.advanceTimersByTime(299);
      });
      expect(lastParams().search).toBeUndefined();
      expect(rowValues()).toHaveLength(4);

      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(lastParams().search).toBe('WS-1');
      expect(rowValues()).toEqual(['Host name:ws-1', 'Host name:ws-12', 'Host name:srv-ws-1']);
    });
  });

  it('filters by type', async () => {
    renderFlyout([ip('10.0.0.8'), host('ws-1')]);

    await userEvent.click(screen.getByTestId('cases-observables-type-filter-button'));
    await waitForEuiPopoverOpen();
    await userEvent.click(
      screen.getByTestId(`cases-observables-type-filter-option-${OBSERVABLE_TYPE_HOSTNAME.key}`)
    );

    expect(lastParams().typeKeys).toEqual([OBSERVABLE_TYPE_HOSTNAME.key]);
    expect(rowValues()).toEqual(['Host name:ws-1']);
  });

  it('says, and announces, when nothing matches the search', async () => {
    renderFlyout([ip('10.0.0.8')]);
    const message = 'No shared observables match your search or type filter.';

    await userEvent.type(screen.getByTestId(`${TEST_SUBJ}-search`), 'no such value');

    expect(
      await within(screen.getByTestId(`${TEST_SUBJ}-table`)).findByText(message)
    ).toBeInTheDocument();
    expect(screen.getAllByRole('status').some((region) => region.textContent === message)).toBe(
      true
    );
  });

  describe('while the list loads or fails', () => {
    let listSpy: jest.SpyInstance | undefined;

    const listState = (state: Partial<sharedObservablesList.SharedObservablesList>) => {
      listSpy = jest.spyOn(sharedObservablesList, 'useSharedObservablesList').mockReturnValue({
        observables: [],
        total: 0,
        totalShared: 3,
        pageIndex: 0,
        pageSize: 25,
        selectedTypeKeys: [],
        hasPreviousPage: false,
        hasNextPage: false,
        isLoading: false,
        isFetching: false,
        isPreviousData: false,
        isError: false,
        goToPreviousPage: jest.fn(),
        goToNextPage: jest.fn(),
        setPageSize: jest.fn(),
        setSelectedTypeKeys: jest.fn(),
        ...state,
      });
    };

    afterEach(() => {
      listSpy?.mockRestore();
    });

    it('shows a skeleton, not the empty message, before the first page loads', () => {
      listState({ isLoading: true, isFetching: true });
      renderFlyout(ips(3));

      expect(screen.getByTestId(`${TEST_SUBJ}-loading`)).toBeInTheDocument();
      expect(screen.queryByTestId(`${TEST_SUBJ}-table`)).not.toBeInTheDocument();
      expect(
        screen.queryByText('No shared observables match your search or type filter.')
      ).not.toBeInTheDocument();
    });

    it('says the list could not load', () => {
      listState({ isError: true });
      renderFlyout(ips(3));

      expect(screen.getByTestId(`${TEST_SUBJ}-table`)).toHaveTextContent(
        'Shared observables could not be loaded. Close the flyout and try again.'
      );
    });
  });

  it('copies a value', async () => {
    renderFlyout([ip('10.0.0.8')]);

    await userEvent.click(screen.getByTestId(`${TEST_SUBJ}-copy-IPv4:10.0.0.8`));

    expect(copyToClipboardMock).toHaveBeenCalledTimes(1);
    expect(copyToClipboardMock).toHaveBeenCalledWith('10.0.0.8');
  });

  it('closes from its close button', async () => {
    renderFlyout([ip('10.0.0.8')]);

    await userEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('links to the similar case from its title, in a new tab', () => {
    renderFlyout([ip('10.0.0.8')]);

    const caseLink = within(screen.getByTestId(`${TEST_SUBJ}-subtitle`)).getByRole('link', {
      name: /^Beaconing to acme-cdn\.net from finance hosts \(.*opens in a new tab or window\)$/,
    });
    expect(caseLink).toHaveAttribute('href', '/app/security/cases/similar-case-id');
    expect(caseLink).toHaveAttribute('target', '_blank');

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    caseLink.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(false);
    expect(navigateToCaseView).not.toHaveBeenCalled();
  });
});
