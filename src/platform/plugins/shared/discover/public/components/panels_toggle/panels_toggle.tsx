/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactElement,
  type Ref,
} from 'react';
import { i18n } from '@kbn/i18n';
import { useIsWithinBreakpoints } from '@elastic/eui';
import { IconButtonGroup } from '@kbn/shared-ux-button-toolbar';
import { setChartHidden, setSidebarHidden, setTableHidden } from '@kbn/discover-utils';
import { useAppStateSelector } from '../../application/main/state_management/redux';
import {
  internalStateActions,
  useCurrentTabAction,
  useInternalStateDispatch,
} from '../../application/main/state_management/redux';
import { useDiscoverServices } from '../../hooks/use_discover_services';

const disabledCollapsingTooltip = i18n.translate(
  'discover.panelsToggle.atLeastOnePanelMustRemain',
  {
    defaultMessage: 'You must keep at least one area visible',
  }
);

export interface PanelsToggleProps {
  omitChartButton?: boolean;
  omitTableButton?: boolean;
  dataTestSubjSuffix?: string;
}

/**
 * Holds the toggle that requested its chart button focus to be handed over, see `useLinkedPanelsToggles`.
 */
type ChartButtonFocusRequestRef = MutableRefObject<symbol | undefined>;

interface LinkedPanelsToggleProps extends PanelsToggleProps {
  chartButtonFocusRequestRef?: ChartButtonFocusRequestRef;
}

const getSidebarButton = ({
  isHidden,
  toggleSidebar,
}: {
  isHidden: boolean;
  toggleSidebar: () => void;
}) => {
  const label = isHidden
    ? i18n.translate('discover.panelsToggle.showSidebarButton', {
        defaultMessage: 'Show field list',
      })
    : i18n.translate('discover.panelsToggle.hideSidebarButton', {
        defaultMessage: 'Hide field list',
      });

  return {
    label,
    iconType: isHidden ? 'transitionLeftIn' : 'transitionLeftOut',
    'data-test-subj': isHidden ? 'dscShowSidebarButton' : 'dscHideSidebarButton',
    'aria-expanded': !isHidden,
    'aria-controls': 'discover-sidebar',
    toolTipContent: label,
    onClick: toggleSidebar,
  };
};

const getChartButton = ({
  isHidden,
  toggleChart,
  isDisabled,
  buttonRef,
}: {
  isHidden: boolean;
  toggleChart: () => void;
  isDisabled?: boolean;
  buttonRef: Ref<HTMLButtonElement>;
}) => {
  const label = isHidden
    ? i18n.translate('discover.panelsToggle.showChartButton', {
        defaultMessage: 'Show visualization',
      })
    : i18n.translate('discover.panelsToggle.hideChartButton', {
        defaultMessage: 'Hide visualization',
      });

  return {
    label,
    iconType: isHidden ? 'transitionTopIn' : 'transitionTopOut',
    'data-test-subj': isHidden ? 'dscShowHistogramButton' : 'dscHideHistogramButton',
    'aria-expanded': !isHidden,
    'aria-controls': 'unifiedHistogramCollapsablePanel',
    isDisabled,
    toolTipContent: isDisabled ? disabledCollapsingTooltip : label,
    onClick: toggleChart,
    buttonRef,
  };
};

const getTableButton = ({
  isHidden,
  toggleTable,
  isDisabled,
}: {
  isHidden: boolean;
  toggleTable: () => void;
  isDisabled?: boolean;
}) => {
  const label = isHidden
    ? i18n.translate('discover.panelsToggle.showTableButton', {
        defaultMessage: 'Show results table',
      })
    : i18n.translate('discover.panelsToggle.hideTableButton', {
        defaultMessage: 'Hide results table',
      });

  return {
    label,
    iconType: isHidden ? 'transitionBottomIn' : 'transitionBottomOut',
    'data-test-subj': isHidden ? 'dscShowTableButton' : 'dscHideTableButton',
    'aria-expanded': !isHidden,
    isDisabled,
    toolTipContent: isDisabled ? disabledCollapsingTooltip : label,
    onClick: toggleTable,
  };
};

const InternalPanelsToggle: React.FC<LinkedPanelsToggleProps> = ({
  omitChartButton = false,
  omitTableButton = false,
  dataTestSubjSuffix,
  chartButtonFocusRequestRef,
}) => {
  const { storage } = useDiscoverServices();
  const dispatch = useInternalStateDispatch();
  const updateAppState = useCurrentTabAction(internalStateActions.updateAppState);
  const isChartHidden = useAppStateSelector((state) => Boolean(state.hideChart));
  const isTableHidden = useAppStateSelector((state) => Boolean(state.hideTable));
  const isSidebarHidden = useAppStateSelector((state) => Boolean(state.hideSidebar));
  const isMobile = useIsWithinBreakpoints(['xs', 's']);
  const chartButtonRef = useRef<HTMLButtonElement>(null);
  const [toggleId] = useState(() => Symbol('panelsToggle'));

  const onToggleChart = useCallback(() => {
    const hideChart = !isChartHidden;
    if (chartButtonFocusRequestRef) {
      chartButtonFocusRequestRef.current = toggleId;
    }
    setChartHidden(storage, 'discover', hideChart);
    dispatch(updateAppState({ appState: { hideChart } }));
  }, [chartButtonFocusRequestRef, dispatch, isChartHidden, storage, toggleId, updateAppState]);

  // Take over focus requested by the linked toggle once this one is shown, either by mounting
  // (default chart) or by becoming visible while staying mounted (custom chart sections).
  useEffect(() => {
    const requestingToggleId = chartButtonFocusRequestRef?.current;
    const chartButton = chartButtonRef.current;

    if (!chartButtonFocusRequestRef || !chartButton || !requestingToggleId) {
      return;
    }

    // the requesting toggle is hidden now; the other one takes over focus
    if (requestingToggleId === toggleId) {
      return;
    }

    chartButtonFocusRequestRef.current = undefined;
    chartButton.focus();
  }, [chartButtonFocusRequestRef, isChartHidden, toggleId]);

  const onToggleTable = useCallback(() => {
    const hideTable = !isTableHidden;
    setTableHidden(storage, 'discover', hideTable);
    dispatch(updateAppState({ appState: { hideTable } }));
  }, [dispatch, isTableHidden, storage, updateAppState]);

  const onToggleSidebar = useCallback(() => {
    const hideSidebar = !isSidebarHidden;
    setSidebarHidden(storage, 'discover', hideSidebar);
    dispatch(updateAppState({ appState: { hideSidebar } }));
  }, [dispatch, isSidebarHidden, storage, updateAppState]);

  const disableHideChart = isTableHidden && !isChartHidden;
  const disableHideTable = isChartHidden && !isTableHidden;

  const buttons = [];

  if (!isMobile) {
    buttons.push(
      getSidebarButton({
        isHidden: isSidebarHidden,
        toggleSidebar: onToggleSidebar,
      })
    );
  }

  if (!omitChartButton) {
    buttons.push(
      getChartButton({
        isHidden: isChartHidden,
        toggleChart: onToggleChart,
        isDisabled: disableHideChart,
        buttonRef: chartButtonRef,
      })
    );
  }

  if (!omitTableButton) {
    buttons.push(
      getTableButton({
        isHidden: isTableHidden,
        toggleTable: onToggleTable,
        isDisabled: disableHideTable,
      })
    );
  }

  if (!buttons.length) {
    return null;
  }

  return (
    <IconButtonGroup
      data-test-subj={`dscPanelsToggle${dataTestSubjSuffix ?? ''}`}
      legend={i18n.translate('discover.panelsToggle.panelsVisibilityLegend', {
        defaultMessage: 'Panels visibility',
      })}
      buttonSize="s"
      buttons={buttons}
    />
  );
};

/**
 * Toggles the visibility of the Discover panels (field list, chart, results table).
 */
export const PanelsToggle: React.FC<PanelsToggleProps> = InternalPanelsToggle;

export interface LinkedPanelsToggles {
  chartToolbarPanelsToggle: ReactElement;
  tableToolbarPanelsToggle: ReactElement;
}

/**
 * Creates the chart toolbar and table toolbar panels toggles. Toggling the chart swaps which of
 * them is shown, so they hand keyboard focus over to each other's chart button.
 */
export const useLinkedPanelsToggles = ({
  isChartAvailable,
}: {
  isChartAvailable: boolean;
}): LinkedPanelsToggles => {
  const chartButtonFocusRequestRef: ChartButtonFocusRequestRef = useRef<symbol>();

  return useMemo(
    () => ({
      chartToolbarPanelsToggle: (
        <InternalPanelsToggle
          dataTestSubjSuffix="InHistogram"
          chartButtonFocusRequestRef={chartButtonFocusRequestRef}
        />
      ),
      tableToolbarPanelsToggle: (
        <InternalPanelsToggle
          omitChartButton={!isChartAvailable}
          omitTableButton={!isChartAvailable}
          dataTestSubjSuffix="InPage"
          chartButtonFocusRequestRef={chartButtonFocusRequestRef}
        />
      ),
    }),
    [isChartAvailable]
  );
};
