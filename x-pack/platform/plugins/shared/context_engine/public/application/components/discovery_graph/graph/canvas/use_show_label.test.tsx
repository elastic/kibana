/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useShowLabel } from './use_show_label';

type Transform = [number, number, number];

const MOCK_BASE = 14;
const MOCK_MIN_SCALE = 0.6875;
const MOCK_MIN_FONT_PX = MOCK_BASE * MOCK_MIN_SCALE;

let mockTransform: Transform = [0, 0, 0.2];

jest.mock('@elastic/eui', () => {
  const original = jest.requireActual('@elastic/eui');
  return {
    ...original,
    useEuiTheme: () => ({
      euiTheme: {
        base: MOCK_BASE,
        font: { scale: { xxxs: MOCK_MIN_SCALE } },
      },
    }),
  };
});

jest.mock('@xyflow/react', () => ({
  useStore: (selector: (state: { transform: Transform }) => boolean) =>
    selector({ transform: mockTransform }),
}));

describe('useShowLabel', () => {
  it('is false when the label would render below the minimum font size', () => {
    mockTransform = [0, 0, 0.2];
    const fontSizeBelowMin = (MOCK_MIN_FONT_PX - 0.1) / mockTransform[2];

    const { result } = renderHook(() => useShowLabel(fontSizeBelowMin));
    expect(result.current).toBe(false);
  });

  it('is true when the label meets the minimum font size threshold', () => {
    mockTransform = [0, 0, 0.2];
    const fontSizeAtThreshold = MOCK_MIN_FONT_PX / mockTransform[2];

    const { result } = renderHook(() => useShowLabel(fontSizeAtThreshold));
    expect(result.current).toBe(true);
  });

  it('is true above the minimum font size threshold', () => {
    mockTransform = [0, 0, 0.25];
    const fontSizeAboveMin = MOCK_MIN_FONT_PX / mockTransform[2] + 10;

    const { result } = renderHook(() => useShowLabel(fontSizeAboveMin));
    expect(result.current).toBe(true);
  });
});
