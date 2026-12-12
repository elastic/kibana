/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useState } from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import userEvent from '@testing-library/user-event';
import { getDiscoverInternalStateMock } from '../../__mocks__/discover_state.mock';
import { DiscoverToolkitTestProvider } from '../../__mocks__/test_provider';
import {
  internalStateActions,
  useAppStateSelector,
} from '../../application/main/state_management/redux';
import { useLinkedPanelsToggles } from './use_linked_panels_toggles';

type DiscoverToolkit = ReturnType<typeof getDiscoverInternalStateMock>;

/**
 * Mirrors Discover: the chart section applies `hideChart` one update later than the app state, the
 * chart toolbar toggle is shown with the chart section and the table toolbar toggle while the chart
 * is hidden. Custom chart sections keep their toolbar mounted and hide it.
 */
const LinkedPanelsToggles = ({ keepChartToolbarMounted }: { keepChartToolbarMounted: boolean }) => {
  const isChartHidden = useAppStateSelector((state) => Boolean(state.hideChart));
  const [isChartVisible, setIsChartVisible] = useState(!isChartHidden);

  useEffect(() => setIsChartVisible(!isChartHidden), [isChartHidden]);

  const { chartToolbarPanelsToggle, tableToolbarPanelsToggle } = useLinkedPanelsToggles({
    isChartAvailable: true,
    isChartVisible,
  });

  return (
    <>
      {(keepChartToolbarMounted || isChartVisible) && (
        <div hidden={!isChartVisible}>{chartToolbarPanelsToggle}</div>
      )}
      {isChartHidden && tableToolbarPanelsToggle}
    </>
  );
};

const setupToolkit = async (): Promise<DiscoverToolkit> => {
  const toolkit = getDiscoverInternalStateMock();

  await toolkit.initializeTabs();
  await toolkit.initializeSingleTab({ tabId: toolkit.getCurrentTab().id });

  toolkit.internalState.dispatch(
    internalStateActions.setAppState({
      tabId: toolkit.getCurrentTab().id,
      appState: { hideChart: false, hideTable: false, hideSidebar: false },
    })
  );

  return toolkit;
};

const renderLinkedToggles = async ({
  keepChartToolbarMounted,
}: {
  keepChartToolbarMounted: boolean;
}): Promise<DiscoverToolkit> => {
  const toolkit = await setupToolkit();

  renderWithKibanaRenderContext(
    <DiscoverToolkitTestProvider toolkit={toolkit}>
      <LinkedPanelsToggles keepChartToolbarMounted={keepChartToolbarMounted} />
    </DiscoverToolkitTestProvider>
  );

  return toolkit;
};

const getChartToolbarToggle = () => within(screen.getByTestId('dscPanelsToggleInHistogram'));
const getTableToolbarToggle = () => within(screen.getByTestId('dscPanelsToggleInPage'));

describe('useLinkedPanelsToggles', () => {
  it.each([
    ['unmounted (default chart)', false],
    ['kept mounted (custom chart section)', true],
  ])(
    'should hand focus over between the chart buttons when the chart toolbar is %s while hidden',
    async (_, keepChartToolbarMounted) => {
      const user = userEvent.setup();
      await renderLinkedToggles({ keepChartToolbarMounted });

      await user.click(getChartToolbarToggle().getByTestId('dscHideHistogramButton'));

      await waitFor(() =>
        expect(getTableToolbarToggle().getByTestId('dscShowHistogramButton')).toHaveFocus()
      );

      await user.click(getTableToolbarToggle().getByTestId('dscShowHistogramButton'));

      await waitFor(() =>
        expect(getChartToolbarToggle().getByTestId('dscHideHistogramButton')).toHaveFocus()
      );
    }
  );

  it('should omit the chart and table buttons of the table toolbar toggle when the chart is not available', async () => {
    const toolkit = await setupToolkit();
    const TableToolbarToggle = () =>
      useLinkedPanelsToggles({ isChartAvailable: false, isChartVisible: false })
        .tableToolbarPanelsToggle;

    renderWithKibanaRenderContext(
      <DiscoverToolkitTestProvider toolkit={toolkit}>
        <TableToolbarToggle />
      </DiscoverToolkitTestProvider>
    );

    expect(await screen.findByTestId('dscPanelsToggleInPage')).toBeInTheDocument();
    expect(screen.queryByTestId('dscShowHistogramButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dscHideHistogramButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dscShowTableButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dscHideTableButton')).not.toBeInTheDocument();
  });

  it('should not take focus when the chart is toggled outside of the linked toggles', async () => {
    const toolkit = await renderLinkedToggles({ keepChartToolbarMounted: false });

    act(() => {
      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId: toolkit.getCurrentTab().id,
          appState: { hideChart: true },
        })
      );
    });

    expect(await screen.findByTestId('dscPanelsToggleInPage')).toBeInTheDocument();
    expect(getTableToolbarToggle().getByTestId('dscShowHistogramButton')).not.toHaveFocus();
  });
});
