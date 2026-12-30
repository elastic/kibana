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
import type { SimilarCaseUI } from '../../../common/ui/types';
import { renderWithTestingProviders } from '../../common/mock';
import { useCaseViewNavigation } from '../../common/navigation/hooks';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { mockCase } from '../../containers/mock';
import { useCaseConfigureResponse } from '../configure_cases/__mock__';
import { SharedObservablesFlyout } from './shared_observables_flyout';
import * as sharedObservablesList from './use_shared_observables_list';

jest.mock('../../containers/configure/use_get_case_configuration');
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
const useCaseViewNavigationMock = useCaseViewNavigation as jest.Mock;

const TEST_SUBJ = 'similar-cases-shared-observables-flyout';

const ip = (value: string) => ({
  typeKey: OBSERVABLE_TYPE_IPV4.key,
  typeLabel: OBSERVABLE_TYPE_IPV4.label,
  value,
});

const host = (value: string) => ({
  typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
  typeLabel: OBSERVABLE_TYPE_HOSTNAME.label,
  value,
});

const ips = (count: number) => Array.from({ length: count }, (_, index) => ip(`10.0.0.${index}`));

const similarCase = (similarities: SimilarCaseUI['similarities']): SimilarCaseUI => ({
  ...mockCase,
  id: 'similar-case-id',
  title: 'Beaconing to acme-cdn.net from finance hosts',
  similarities,
});

const rowValues = () =>
  within(screen.getByTestId(`${TEST_SUBJ}-table`))
    .queryAllByTestId(new RegExp(`^${TEST_SUBJ}-row-`))
    .map((row) => row.getAttribute('data-test-subj')?.replace(`${TEST_SUBJ}-row-`, ''));

describe('SharedObservablesFlyout', () => {
  const onClose = jest.fn();
  const navigateToCaseView = jest.fn();

  const renderFlyout = (theCase: SimilarCaseUI) =>
    renderWithTestingProviders(
      <SharedObservablesFlyout
        sourceCaseId="source-case-id"
        similarCase={theCase}
        onClose={onClose}
      />
    );

  beforeEach(() => {
    jest.clearAllMocks();
    useGetCaseConfigurationMock.mockReturnValue(useCaseConfigureResponse);
    useCaseViewNavigationMock.mockReturnValue({
      getCaseViewUrl: jest.fn().mockReturnValue('/app/security/cases/similar-case-id'),
      navigateToCaseView,
    });
  });

  it('names the similar case and how many observables it shares', () => {
    renderFlyout(similarCase({ observables: ips(3), totalObservables: 4353 }));

    // EUI's Jest build stubs the flyout without its aria-labelledby, so the dialog's name, its
    // title, is checked in the browser.
    expect(
      screen.getByRole('heading', { level: 2, name: 'Shared observables' })
    ).toBeInTheDocument();
    expect(screen.getByTestId(`${TEST_SUBJ}-subtitle`)).toHaveTextContent(
      '4,353 observables shared with Beaconing to acme-cdn.net from finance hosts'
    );
  });

  it('says only the listed observables show when more are shared', () => {
    renderFlyout(similarCase({ observables: ips(3), totalObservables: 4353 }));

    expect(screen.getByTestId(`${TEST_SUBJ}-partial`)).toHaveTextContent(
      'Only the first 3 shared observables are listed here.'
    );
  });

  it('has no note when every shared observable is listed', () => {
    renderFlyout(similarCase({ observables: ips(3), totalObservables: 3 }));

    expect(screen.queryByTestId(`${TEST_SUBJ}-partial`)).not.toBeInTheDocument();
  });

  it('lists each shared observable with its type and value', () => {
    renderFlyout(similarCase({ observables: [ip('10.0.0.8'), host('ws-1')], totalObservables: 2 }));

    expect(rowValues()).toEqual(['IPv4:10.0.0.8', 'Host name:ws-1']);
    expect(screen.getByTestId(`${TEST_SUBJ}-row-Host name:ws-1`)).toHaveTextContent('Host name');
  });

  it('pages the shared observables', async () => {
    renderFlyout(similarCase({ observables: ips(30), totalObservables: 30 }));

    expect(rowValues()).toHaveLength(25);

    await userEvent.click(screen.getByTestId('cases-observables-table-next-page'));

    expect(rowValues()).toEqual(
      ips(30)
        .slice(25)
        .map(({ value }) => `IPv4:${value}`)
    );
  });

  describe('search', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('searches anywhere in the values, once typing pauses', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      renderFlyout(
        similarCase({ observables: [host('ws-1'), host('ws-12'), host('srv-ws-1'), host('ws-2')] })
      );

      await user.type(screen.getByTestId(`${TEST_SUBJ}-search`), 'WS-1');
      act(() => {
        jest.advanceTimersByTime(299);
      });
      expect(rowValues()).toHaveLength(4);

      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(rowValues()).toEqual(['Host name:ws-1', 'Host name:ws-12', 'Host name:srv-ws-1']);
    });
  });

  it('filters by type', async () => {
    renderFlyout(similarCase({ observables: [ip('10.0.0.8'), host('ws-1')], totalObservables: 2 }));

    await userEvent.click(screen.getByTestId('cases-observables-type-filter-button'));
    await waitForEuiPopoverOpen();
    await userEvent.click(
      screen.getByTestId(`cases-observables-type-filter-option-${OBSERVABLE_TYPE_HOSTNAME.key}`)
    );

    expect(rowValues()).toEqual(['Host name:ws-1']);
  });

  it('says, and announces, when nothing matches the search', async () => {
    renderFlyout(similarCase({ observables: [ip('10.0.0.8')], totalObservables: 1 }));
    const message = 'No shared observables match your search or type filter.';

    await userEvent.type(screen.getByTestId(`${TEST_SUBJ}-search`), 'no such value');

    expect(
      await within(screen.getByTestId(`${TEST_SUBJ}-table`)).findByText(message)
    ).toBeInTheDocument();
    expect(screen.getAllByRole('status').some((region) => region.textContent === message)).toBe(
      true
    );
  });

  it('says only the listed observables were searched when the list is partial', async () => {
    renderFlyout(similarCase({ observables: ips(3), totalObservables: 4353 }));

    await userEvent.type(screen.getByTestId(`${TEST_SUBJ}-search`), 'no such value');

    expect(
      await within(screen.getByTestId(`${TEST_SUBJ}-table`)).findByText(
        'None of the first 3 shared observables match your search or type filter.'
      )
    ).toBeInTheDocument();
  });

  describe('while the list loads or fails', () => {
    let listSpy: jest.SpyInstance | undefined;

    const listState = (state: Partial<sharedObservablesList.SharedObservablesList>) => {
      listSpy = jest.spyOn(sharedObservablesList, 'useSharedObservablesList').mockReturnValue({
        observables: [],
        total: 0,
        totalShared: 3,
        reachable: 3,
        isPartial: false,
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
      renderFlyout(similarCase({ observables: ips(3), totalObservables: 3 }));

      expect(screen.getByTestId(`${TEST_SUBJ}-loading`)).toBeInTheDocument();
      expect(screen.queryByTestId(`${TEST_SUBJ}-table`)).not.toBeInTheDocument();
      expect(
        screen.queryByText('No shared observables match your search or type filter.')
      ).not.toBeInTheDocument();
    });

    it('says the list could not load', () => {
      listState({ isError: true });
      renderFlyout(similarCase({ observables: ips(3), totalObservables: 3 }));

      expect(screen.getByTestId(`${TEST_SUBJ}-table`)).toHaveTextContent(
        'Shared observables could not be loaded. Close the flyout and try again.'
      );
    });
  });

  it('copies a value', async () => {
    renderFlyout(similarCase({ observables: [ip('10.0.0.8')], totalObservables: 1 }));

    await userEvent.click(screen.getByTestId(`${TEST_SUBJ}-copy-IPv4:10.0.0.8`));

    expect(copyToClipboardMock).toHaveBeenCalledTimes(1);
    expect(copyToClipboardMock).toHaveBeenCalledWith('10.0.0.8');
  });

  it('closes from its close button', async () => {
    renderFlyout(similarCase({ observables: [ip('10.0.0.8')], totalObservables: 1 }));

    await userEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('links to the similar case from its title, in a new tab', () => {
    renderFlyout(similarCase({ observables: [ip('10.0.0.8')], totalObservables: 1 }));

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
