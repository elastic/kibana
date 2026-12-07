/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import userEvent from '@testing-library/user-event';
import { getDiscoverInternalStateMock } from '../../__mocks__/discover_state.mock';
import { PanelsToggle, type PanelsToggleProps, useLinkedPanelsToggles } from './panels_toggle';
import { DiscoverToolkitTestProvider } from '../../__mocks__/test_provider';
import {
  internalStateActions,
  useAppStateSelector,
} from '../../application/main/state_management/redux';

describe('Panels toggle component', () => {
  const renderComponent = async ({
    omitChartButton, // this tells us if we have a chart available or not (for example time based vs non-time based data)
    omitTableButton, // this tells us if we have a table available or not (for no data/error)
    hideChart, // this tells us if the chart is currently collapsed or not
    hideTable, // this tells us if the table is currently collapsed or not
    hideSidebar, // this tells us if the sidebar is currently collapsed or not
  }: PanelsToggleProps & { hideChart: boolean; hideTable: boolean; hideSidebar: boolean }) => {
    const toolkit = getDiscoverInternalStateMock();

    await toolkit.initializeTabs();
    await toolkit.initializeSingleTab({ tabId: toolkit.getCurrentTab().id });

    toolkit.internalState.dispatch(
      internalStateActions.setAppState({
        tabId: toolkit.getCurrentTab().id,
        appState: { hideChart, hideTable, hideSidebar },
      })
    );

    renderWithKibanaRenderContext(
      <DiscoverToolkitTestProvider toolkit={toolkit}>
        <PanelsToggle omitChartButton={omitChartButton} omitTableButton={omitTableButton} />
      </DiscoverToolkitTestProvider>
    );

    return toolkit;
  };

  it('should render correctly when sidebar is visible and histogram is visible', async () => {
    await renderComponent({
      hideChart: false,
      hideTable: false,
      hideSidebar: false,
      omitChartButton: false,
      omitTableButton: false,
    });

    expect(screen.getByTestId('dscHideSidebarButton')).toBeVisible();
    expect(screen.queryByTestId('dscShowSidebarButton')).not.toBeInTheDocument();

    expect(screen.getByTestId('dscHideHistogramButton')).toBeVisible();
    expect(screen.queryByTestId('dscShowHistogramButton')).not.toBeInTheDocument();

    expect(screen.getByTestId('dscHideTableButton')).toBeVisible();
    expect(screen.queryByTestId('dscShowTableButton')).not.toBeInTheDocument();
  });

  it('should render correctly when sidebar is collapsed and histogram is visible', async () => {
    const user = userEvent.setup();
    const toolkit = await renderComponent({
      hideChart: false,
      hideTable: false,
      hideSidebar: true,
      omitChartButton: false,
      omitTableButton: false,
    });

    expect(screen.getByTestId('dscShowSidebarButton')).toBeVisible();
    expect(screen.queryByTestId('dscHideSidebarButton')).not.toBeInTheDocument();

    expect(screen.getByTestId('dscHideHistogramButton')).toBeVisible();
    expect(screen.queryByTestId('dscShowHistogramButton')).not.toBeInTheDocument();

    expect(screen.getByTestId('dscHideTableButton')).toBeVisible();
    expect(screen.queryByTestId('dscShowTableButton')).not.toBeInTheDocument();

    const storageSetSpy = jest.spyOn(toolkit.services.storage, 'set');

    await user.click(screen.getByTestId('dscShowSidebarButton'));

    await waitFor(() => {
      expect(storageSetSpy).toHaveBeenCalledWith('discover:sidebarHidden', false);
      expect(toolkit.getCurrentTab().appState.hideSidebar).toBe(false);
    });
  });

  it('should render correctly when sidebar is visible and chart/table toggles are omitted', async () => {
    await renderComponent({
      hideChart: false,
      hideTable: false,
      hideSidebar: false,
      omitChartButton: true,
      omitTableButton: true,
    });

    expect(screen.getByTestId('dscHideSidebarButton')).toBeVisible();
    expect(screen.queryByTestId('dscShowSidebarButton')).not.toBeInTheDocument();

    expect(screen.queryByTestId('dscHideHistogramButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dscShowHistogramButton')).not.toBeInTheDocument();

    expect(screen.queryByTestId('dscHideTableButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dscShowTableButton')).not.toBeInTheDocument();
  });

  it('should render correctly when both sidebar and histogram are collapsed', async () => {
    await renderComponent({
      hideChart: true,
      hideTable: false,
      hideSidebar: true,
      omitChartButton: false,
      omitTableButton: false,
    });

    expect(screen.queryByTestId('dscHideSidebarButton')).not.toBeInTheDocument();
    expect(screen.getByTestId('dscShowSidebarButton')).toBeVisible();

    expect(screen.queryByTestId('dscHideHistogramButton')).not.toBeInTheDocument();
    expect(screen.getByTestId('dscShowHistogramButton')).toBeVisible();

    expect(screen.getByTestId('dscHideTableButton')).toBeVisible();
    expect(screen.queryByTestId('dscShowTableButton')).not.toBeInTheDocument();
  });

  it('should render correctly when sidebar is collapsed and chart/table toggles are omitted', async () => {
    await renderComponent({
      hideChart: false,
      hideTable: false,
      hideSidebar: true,
      omitChartButton: true,
      omitTableButton: true,
    });

    expect(screen.queryByTestId('dscHideSidebarButton')).not.toBeInTheDocument();
    expect(screen.getByTestId('dscShowSidebarButton')).toBeVisible();

    expect(screen.queryByTestId('dscHideHistogramButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dscShowHistogramButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dscHideTableButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dscShowTableButton')).not.toBeInTheDocument();
  });

  it('should disable chart collapse when table is collapsed', async () => {
    await renderComponent({
      hideChart: false,
      hideTable: true,
      hideSidebar: false,
      omitChartButton: false,
      omitTableButton: false,
    });

    expect(screen.getByTestId('dscHideHistogramButton')).toBeDisabled();
  });

  it('should disable table collapse when chart is collapsed', async () => {
    await renderComponent({
      hideChart: true,
      hideTable: false,
      hideSidebar: false,
      omitChartButton: false,
      omitTableButton: false,
    });

    expect(screen.getByTestId('dscHideTableButton')).toBeDisabled();
  });

  it('should persist chart visibility when toggled', async () => {
    const user = userEvent.setup();
    const toolkit = await renderComponent({
      hideChart: false,
      hideTable: false,
      hideSidebar: false,
      omitChartButton: false,
      omitTableButton: false,
    });
    const storageSetSpy = jest.spyOn(toolkit.services.storage, 'set');

    await user.click(screen.getByTestId('dscHideHistogramButton'));

    await waitFor(() => {
      expect(storageSetSpy).toHaveBeenCalledWith('discover:chartHidden', true);
      expect(toolkit.getCurrentTab().appState.hideChart).toBe(true);
    });
  });

  it('should persist table visibility when toggled', async () => {
    const user = userEvent.setup();
    const toolkit = await renderComponent({
      hideChart: false,
      hideTable: false,
      hideSidebar: false,
      omitChartButton: false,
      omitTableButton: false,
    });
    const storageSetSpy = jest.spyOn(toolkit.services.storage, 'set');

    await user.click(screen.getByTestId('dscHideTableButton'));

    await waitFor(() => {
      expect(storageSetSpy).toHaveBeenCalledWith('discover:tableHidden', true);
      expect(toolkit.getCurrentTab().appState.hideTable).toBe(true);
    });
  });

  describe('useLinkedPanelsToggles', () => {
    // Mirrors Discover: the chart toolbar toggle is shown while the chart is visible, the table
    // toolbar toggle while it is hidden. Custom chart sections keep their toolbar mounted.
    const LinkedPanelsToggles = ({
      keepChartToolbarMounted,
    }: {
      keepChartToolbarMounted: boolean;
    }) => {
      const { chartToolbarPanelsToggle, tableToolbarPanelsToggle } = useLinkedPanelsToggles({
        isChartAvailable: true,
      });
      const isChartHidden = useAppStateSelector((state) => Boolean(state.hideChart));

      return (
        <>
          {(keepChartToolbarMounted || !isChartHidden) && chartToolbarPanelsToggle}
          {isChartHidden && tableToolbarPanelsToggle}
        </>
      );
    };

    const renderLinkedToggles = async ({
      keepChartToolbarMounted,
    }: {
      keepChartToolbarMounted: boolean;
    }) => {
      const toolkit = getDiscoverInternalStateMock();

      await toolkit.initializeTabs();
      await toolkit.initializeSingleTab({ tabId: toolkit.getCurrentTab().id });

      toolkit.internalState.dispatch(
        internalStateActions.setAppState({
          tabId: toolkit.getCurrentTab().id,
          appState: { hideChart: false, hideTable: false, hideSidebar: false },
        })
      );

      renderWithKibanaRenderContext(
        <DiscoverToolkitTestProvider toolkit={toolkit}>
          <LinkedPanelsToggles keepChartToolbarMounted={keepChartToolbarMounted} />
        </DiscoverToolkitTestProvider>
      );

      return toolkit;
    };

    const getChartToolbarToggle = () => within(screen.getByTestId('dscPanelsToggleInHistogram'));
    const getTableToolbarToggle = () => within(screen.getByTestId('dscPanelsToggleInPage'));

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
      const toolkit = getDiscoverInternalStateMock();

      await toolkit.initializeTabs();
      await toolkit.initializeSingleTab({ tabId: toolkit.getCurrentTab().id });

      const TableToolbarToggle = () =>
        useLinkedPanelsToggles({ isChartAvailable: false }).tableToolbarPanelsToggle;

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

      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId: toolkit.getCurrentTab().id,
          appState: { hideChart: true },
        })
      );

      expect(await screen.findByTestId('dscPanelsToggleInPage')).toBeInTheDocument();
      expect(getTableToolbarToggle().getByTestId('dscShowHistogramButton')).not.toHaveFocus();
    });
  });
});
