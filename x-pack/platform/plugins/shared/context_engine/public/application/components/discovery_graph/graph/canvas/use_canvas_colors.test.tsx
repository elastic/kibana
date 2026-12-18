/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider, useEuiTheme, type EuiThemeColorMode } from '@elastic/eui';
import { renderHook } from '@testing-library/react';
import React from 'react';
import { useCanvasColors } from './use_canvas_colors';

const renderWithColorMode = (colorMode: EuiThemeColorMode) =>
  renderHook(() => ({ canvasColors: useCanvasColors(), colors: useEuiTheme().euiTheme.colors }), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <EuiProvider colorMode={colorMode}>{children}</EuiProvider>
    ),
  });

describe('useCanvasColors', () => {
  it('uses the primary background tokens in light mode', () => {
    const {
      result: {
        current: { canvasColors, colors },
      },
    } = renderWithColorMode('light');

    expect(canvasColors).toEqual({
      background: colors.backgroundBasePrimary,
      grid: colors.backgroundLightPrimary,
      edge: colors.borderStrongAccent,
    });
  });

  it('uses the design colors in dark mode', () => {
    const {
      result: {
        current: { canvasColors, colors },
      },
    } = renderWithColorMode('dark');

    expect(canvasColors).toEqual({
      background: '#0A1730',
      grid: '#182A4E',
      edge: colors.borderStrongAccent,
    });
  });
});
