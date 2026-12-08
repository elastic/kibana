/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo, useState, type ReactElement } from 'react';
import { PanelsToggle } from './panels_toggle';
import { FocusHandover } from './use_focus_handover';

export interface UseLinkedPanelsTogglesParams {
  isChartAvailable: boolean;
  /**
   * Whether the chart section is shown. It has to follow the rendered chart section rather than the
   * `hideChart` app state, which is applied to the chart section asynchronously.
   */
  isChartVisible: boolean;
}

export interface LinkedPanelsToggles {
  /** Rendered in the chart toolbar while the chart is shown */
  chartToolbarPanelsToggle: ReactElement;
  /** Rendered in the results table toolbar while the chart is unavailable or hidden */
  tableToolbarPanelsToggle: ReactElement;
}

/**
 * Creates the chart toolbar and table toolbar panels toggles. Toggling the chart swaps which of
 * them is shown, so they hand keyboard focus over to each other's chart button.
 */
export const useLinkedPanelsToggles = ({
  isChartAvailable,
  isChartVisible,
}: UseLinkedPanelsTogglesParams): LinkedPanelsToggles => {
  const [handover] = useState(() => new FocusHandover());

  const chartToolbarPanelsToggle = useMemo(
    () => (
      <PanelsToggle
        dataTestSubjSuffix="InHistogram"
        chartButtonFocusHandover={{ handover, isShown: isChartVisible }}
      />
    ),
    [handover, isChartVisible]
  );

  const tableToolbarPanelsToggle = useMemo(
    () => (
      <PanelsToggle
        omitChartButton={!isChartAvailable}
        omitTableButton={!isChartAvailable}
        dataTestSubjSuffix="InPage"
        chartButtonFocusHandover={{ handover, isShown: !isChartVisible }}
      />
    ),
    [handover, isChartAvailable, isChartVisible]
  );

  return { chartToolbarPanelsToggle, tableToolbarPanelsToggle };
};
