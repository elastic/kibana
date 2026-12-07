/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { renderHook } from '@testing-library/react';
import { LayoutConfigProvider, type LayoutConfig } from './layout_config_context';
import { LayoutStateProvider, useLayoutState } from './layout_state_context';
import type { ChromeLayoutSlots } from './layout.types';

const getApplicationMargins = (config: LayoutConfig, slots: ChromeLayoutSlots = {}) => {
  const { result } = renderHook(() => useLayoutState(), {
    wrapper: ({ children }) => (
      <LayoutConfigProvider value={config}>
        <LayoutStateProvider {...slots}>{children}</LayoutStateProvider>
      </LayoutConfigProvider>
    ),
  });
  const {
    applicationMarginTop,
    applicationMarginRight,
    applicationMarginBottom,
    applicationMarginLeft,
  } = result.current;

  return {
    top: applicationMarginTop,
    right: applicationMarginRight,
    bottom: applicationMarginBottom,
    left: applicationMarginLeft,
  };
};

describe('LayoutStateProvider application margins', () => {
  it('defaults to no margins', () => {
    expect(getApplicationMargins({})).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it('leaves out the margin next to the header and navigation', () => {
    const margins = getApplicationMargins(
      { applicationMargin: 8 },
      { header: <div />, navigation: <div /> }
    );

    expect(margins).toEqual({ top: 0, right: 8, bottom: 8, left: 0 });
  });

  it('applies the margin on every side when there is no header or navigation', () => {
    expect(getApplicationMargins({ applicationMargin: 8 })).toEqual({
      top: 8,
      right: 8,
      bottom: 8,
      left: 8,
    });
  });

  it('lets a per-side margin override the computed one', () => {
    const margins = getApplicationMargins({
      applicationMargin: 8,
      applicationMarginTop: 0,
      applicationMarginLeft: 16,
    });

    expect(margins).toEqual({ top: 0, right: 8, bottom: 8, left: 16 });
  });
});
