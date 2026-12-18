/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EuiThemeComputed } from '@elastic/eui';
import { calculateWidthFromEntries } from '@kbn/calculate-width-from-char-count';
import type { DataViewListItemEnhanced } from './dataview_list';

const DEFAULT_WIDTH = 350;

export const changeDataViewStyles = ({
  fullWidth,
  dataViewsList,
  theme,
}: {
  fullWidth?: boolean;
  dataViewsList: DataViewListItemEnhanced[];
  theme: EuiThemeComputed;
}) => {
  return {
    trigger: {
      maxWidth: fullWidth ? undefined : DEFAULT_WIDTH,
    },
    popoverContent: {
      width: calculateWidthFromEntries(dataViewsList, ['name', 'id'], {
        minWidth: DEFAULT_WIDTH,
      }),
      // The popover panel is capped to the viewport by EUI, so the content must shrink with it
      // instead of overflowing at narrow viewports or high zoom levels (WCAG 1.4.10 Reflow).
      maxWidth: '100%',
    },
  };
};
