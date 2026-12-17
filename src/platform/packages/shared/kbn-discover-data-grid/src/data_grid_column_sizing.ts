/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { clamp } from 'lodash';

import type { DataGridColumnSizing } from './data_grid_column';

/** Committed column widths in CSS pixels, keyed by stable column ID. */
export type DataGridColumnWidths = Readonly<Record<string, number>>;

/** Narrowest width a column computes without a declared minimum, as EuiDataGrid does. */
const DEFAULT_MINIMUM_COLUMN_WIDTH = 100;
/** Narrowest width a column can be resized to, as in EuiDataGrid. */
export const MINIMUM_RESIZED_COLUMN_WIDTH = 40;

export interface ResolvedDataGridColumnSizing {
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly defaultWidth: number;
  readonly grow: number;
  readonly resizable: boolean;
}

const NUMERIC_SIZING_KEYS = ['minWidth', 'maxWidth', 'defaultWidth', 'grow'] as const;

/** Applies the sizing defaults, and throws for values and bounds that cannot be met. */
export const resolveDataGridColumnSizing = (
  columnId: string,
  sizing: DataGridColumnSizing = {}
): ResolvedDataGridColumnSizing => {
  // Validate the sizing values are valid.
  const { minWidth, maxWidth, defaultWidth, grow, resizable = true } = sizing;
  for (const key of NUMERIC_SIZING_KEYS) {
    const value = sizing[key];
    if (value !== undefined && !(Number.isFinite(value) && value >= 0)) {
      throw new Error(
        `Data grid column "${columnId}" needs a finite, non-negative ${key}, not ${value}.`
      );
    }
  }
  if (minWidth !== undefined && maxWidth !== undefined && minWidth > maxWidth) {
    throw new Error(
      `Data grid column "${columnId}" has a minWidth (${minWidth}) above its maxWidth (${maxWidth}).`
    );
  }

  // A column declared narrower than the default minimum, through its default or maximum width,
  // keeps that width, as EuiDataGrid applies its minimum only to columns without a width.
  return {
    minWidth:
      minWidth ??
      Math.min(DEFAULT_MINIMUM_COLUMN_WIDTH, defaultWidth ?? Infinity, maxWidth ?? Infinity),
    maxWidth: maxWidth ?? Infinity,
    defaultWidth: defaultWidth ?? 0,
    grow: grow ?? 1,
    resizable,
  };
};

export interface DataGridColumnSizingEntry {
  readonly id: string;
  readonly sizing: ResolvedDataGridColumnSizing;
}

/**
 * Resolves every column to a whole number of pixels for the available width.
 *
 * A resized width takes precedence over the column's sizing and is bounded only by the resize
 * minimum. The other columns share the remaining space as CSS flexbox shares it between
 * items: each starts at its default width and grows by its weight, and a column that would leave its
 * bounds is frozen at the bound before the rest is shared again. Columns never shrink below their
 * bounds, so the total width exceeds the available width when their minimums do not fit.
 */
export const resolveDataGridColumnWidths = (
  columns: readonly DataGridColumnSizingEntry[],
  overrides: DataGridColumnWidths,
  availableWidth: number
): number[] => {
  const widths: Array<number | undefined> = columns.map(({ id }) =>
    Object.hasOwn(overrides, id) ? Math.max(overrides[id], MINIMUM_RESIZED_COLUMN_WIDTH) : undefined
  );

  let unfrozen = columns.flatMap((_column, index) => (widths[index] === undefined ? [index] : []));
  while (unfrozen.length > 0) {
    const frozenWidth = widths.reduce<number>((total, width) => total + (width ?? 0), 0);
    const totalDefaultWidth = unfrozen.reduce(
      (total, index) => total + columns[index].sizing.defaultWidth,
      0
    );
    const totalGrow = unfrozen.reduce((total, index) => total + columns[index].sizing.grow, 0);
    const freeSpace = Math.max(availableWidth - frozenWidth - totalDefaultWidth, 0);

    const targets = unfrozen.map((index) => {
      const { defaultWidth, grow, minWidth, maxWidth } = columns[index].sizing;
      const share = totalGrow > 0 ? (freeSpace * grow) / totalGrow : 0;
      const target = defaultWidth + share;
      return { index, target, clamped: clamp(target, minWidth, maxWidth) };
    });
    const violation = targets.reduce((total, { target, clamped }) => total + clamped - target, 0);

    // Without a net violation every target is final. Otherwise the columns pushed in the net
    // direction are frozen at their bound, and the space is shared again among the others.
    const frozen =
      violation === 0
        ? targets
        : targets.filter(({ target, clamped }) =>
            violation > 0 ? clamped > target : clamped < target
          );
    frozen.forEach(({ index, clamped }) => {
      widths[index] = clamped;
    });
    unfrozen = unfrozen.filter((index) => widths[index] === undefined);
  }

  // Whole pixels keep the total within the available width, so that rounding never makes the grid
  // scroll horizontally.
  return widths.map((width) => Math.floor(width ?? 0));
};
