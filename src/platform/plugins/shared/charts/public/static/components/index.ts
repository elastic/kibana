/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { withSuspense } from '@kbn/shared-ux-utility';

export { CurrentTime } from './current_time';
export { EmptyPlaceholder } from './empty_placeholder';

export { useCommonChartStyles } from './common_chart_styles';
export * from './endzones';
export * from './time_chart_x_domain';
export * from './warnings';

/**
 * The Lazily-loaded `ColorPicker` component.  Consumers should use `React.Suspense` or
 * the withSuspense` HOC to load this component.
 */
export const ColorPickerLazy = React.lazy(() =>
  import('./color_picker').then(({ ColorPicker }) => ({
    default: ColorPicker,
  }))
);

/**
 * A `ColorPicker` component that is wrapped by the `withSuspense` HOC. This component can
 * be used directly by consumers and will load the `ColorPickerLazy` component lazily with
 * a predefined fallback and error boundary.
 */
export const ColorPicker = withSuspense(ColorPickerLazy);

/**
 * The Lazily-loaded `LegendToggle` component.  Consumers should use `React.Suspense` or
 * the withSuspense` HOC to load this component.
 */
export const LegendToggleLazy = React.lazy(() =>
  import('./legend_toggle').then(({ LegendToggle }) => ({
    default: LegendToggle,
  }))
);

/**
 * A `LegendToggle` component that is wrapped by the `withSuspense` HOC. This component can
 * be used directly by consumers and will load the `LegendToggleLazy` component lazily with
 * a predefined fallback and error boundary.
 */
export const LegendToggle = withSuspense(LegendToggleLazy);
