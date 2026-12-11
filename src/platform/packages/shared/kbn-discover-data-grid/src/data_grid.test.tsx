/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { screen } from '@testing-library/react';

import type { DataGridAppearance } from './data_grid';

import {
  cleanupDataGridTestState,
  mockUseTable,
  mockUseVirtualizer,
  renderGrid,
  resetDataGridTestState,
  virtualizerTestHarness,
} from './data_grid.test.helpers';

describe('DataGrid rendering', () => {
  beforeEach(resetDataGridTestState);
  afterEach(cleanupDataGridTestState);

  it('renders only the virtual window and measures every mounted row', () => {
    renderGrid();

    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(screen.getAllByRole('gridcell')).toHaveLength(6);
    expect(screen.getAllByRole('row')[1].getAttribute('data-striped')).toBe('false');
    expect(screen.getAllByRole('row')[2].getAttribute('data-striped')).toBe('true');
    expect(virtualizerTestHarness.measureElement).toHaveBeenCalledTimes(3);
  });

  it('configures Table and virtualization from stable logical identities', () => {
    renderGrid();

    const tableOptions = mockUseTable.mock.calls[0][0];
    expect(tableOptions.columns).toEqual([
      expect.objectContaining({ accessorFn: expect.any(Function), meta: { ariaLabel: undefined } }),
      expect.objectContaining({ accessorFn: expect.any(Function), meta: { ariaLabel: undefined } }),
    ]);

    const virtualizerOptions = mockUseVirtualizer.mock.calls[0][0];
    expect(virtualizerOptions.count).toBe(100);
    expect(virtualizerOptions.estimateSize(42)).toBe(40);
    expect(virtualizerOptions.overscan).toBe(2);
    expect(virtualizerOptions.getItemKey?.(42)).toBe('row-42');
  });

  it('keeps the header fixed inside the contained scroll owner', () => {
    renderGrid();

    const grid = screen.getByRole('grid');
    const headerRow = screen.getAllByRole('columnheader')[0].parentElement;
    if (!headerRow) {
      throw new Error('Expected the column header to belong to a header row.');
    }

    const headerRowGroup = headerRow.parentElement;
    if (!headerRowGroup) {
      throw new Error('Expected the header row to belong to a header row group.');
    }

    expect(grid.getAttribute('style')).toContain('block-size: 160px');
    expect(getComputedStyle(grid).overflow).toBe('auto');
    expect(getComputedStyle(headerRowGroup).position).toBe('sticky');
  });
});

describe('DataGrid viewport', () => {
  beforeEach(resetDataGridTestState);
  afterEach(cleanupDataGridTestState);

  it('gives a fixed viewport its height in pixels', () => {
    renderGrid({ viewport: { mode: 'fixed', height: 250 } });

    expect(screen.getByRole('grid').getAttribute('style')).toContain('block-size: 250px');
    expect(mockUseVirtualizer.mock.calls[0][0].initialRect).toEqual({ width: 0, height: 250 });
  });

  it('grows a content viewport with its rows, up to its maximum height in pixels', () => {
    renderGrid({ viewport: { mode: 'content', maxHeight: 300 } });

    const { blockSize, maxBlockSize } = getComputedStyle(screen.getByRole('grid'));
    // Without a height of its own, the grid is as tall as its rows.
    expect(blockSize).toBe('');
    expect(maxBlockSize).toBe('300px');
    // Until its height is read, the grid mounts the rows that would fill its maximum height.
    expect(mockUseVirtualizer.mock.calls[0][0].initialRect).toEqual({ width: 0, height: 300 });
  });

  it('fills its container, up to the screen height, by default', () => {
    renderGrid({ viewport: null });

    const grid = screen.getByRole('grid');
    expect(grid.getAttribute('style')).not.toContain('block-size');
    expect(getComputedStyle(grid).blockSize).toBe('100%');
    expect(getComputedStyle(grid).maxBlockSize).toBe('100dvh');
  });
});

describe('DataGrid density', () => {
  beforeEach(resetDataGridTestState);
  afterEach(cleanupDataGridTestState);

  it.each([
    { label: 'the default', cellPadding: undefined, expected: '4px' },
    { label: 'm', cellPadding: 'm', expected: '6px' },
    { label: 'l', cellPadding: 'l', expected: '8px' },
  ] as const)('sets $expected cell padding for $label', ({ cellPadding, expected }) => {
    renderGrid({ density: cellPadding && { cellPadding, fontSize: 's' } });

    const grid = getComputedStyle(screen.getByRole('grid'));
    expect(grid.getPropertyValue('--kbn-data-grid-cell-padding')).toBe(expected);
  });

  it('sizes the text, and sets the minimum cell height from its line height', () => {
    const { unmount } = renderGrid();
    const { fontSize: smallFontSize } = getComputedStyle(screen.getByRole('grid'));
    unmount();

    renderGrid({ density: { cellPadding: 's', fontSize: 'm' } });

    const grid = getComputedStyle(screen.getByRole('grid'));
    expect(grid.fontSize).not.toBe(smallFontSize);
    expect(grid.getPropertyValue('--kbn-data-grid-line-height')).toBe(grid.lineHeight);
  });
});

describe('DataGrid appearance', () => {
  beforeEach(resetDataGridTestState);
  afterEach(cleanupDataGridTestState);

  const hasLine = (element: HTMLElement, side: 'border-block-start' | 'border-block-end') =>
    getComputedStyle(element).getPropertyValue(side).startsWith('1px solid');

  interface Presentation {
    readonly underlinedHeader: boolean;
    readonly lineAboveFirstRow: boolean;
    readonly linesBetweenRows: boolean;
    readonly stripes: boolean;
  }

  const getPresentation = (): Presentation => {
    const [headerRow, firstRow, secondRow] = screen.getAllByRole('row');
    return {
      underlinedHeader: hasLine(headerRow, 'border-block-end'),
      lineAboveFirstRow: hasLine(firstRow, 'border-block-start'),
      linesBetweenRows: hasLine(secondRow, 'border-block-start'),
      stripes:
        getComputedStyle(firstRow).backgroundColor !== getComputedStyle(secondRow).backgroundColor,
    };
  };

  const defaultPresentation: Presentation = {
    underlinedHeader: true,
    lineAboveFirstRow: false,
    linesBetweenRows: true,
    stripes: true,
  };

  it.each<{ description: string; appearance?: DataGridAppearance; expected: Presentation }>([
    { description: 'by default', expected: defaultPresentation },
    {
      description: 'without borders',
      appearance: { border: 'none' },
      expected: { ...defaultPresentation, linesBetweenRows: false },
    },
    {
      description: 'without stripes',
      appearance: { stripes: false },
      expected: { ...defaultPresentation, stripes: false },
    },
  ])('draws the header and rows $description', ({ appearance, expected }) => {
    renderGrid({ appearance });

    expect(getPresentation()).toEqual(expected);
  });

  it('shades the header', () => {
    const { unmount } = renderGrid();
    const [underlinedHeader] = screen.getAllByRole('row');
    const underlinedBackground = getComputedStyle(underlinedHeader).backgroundColor;
    unmount();

    renderGrid({ appearance: { header: 'shade' } });

    const [shadedHeader] = screen.getAllByRole('row');
    expect(getComputedStyle(shadedHeader).backgroundColor).not.toBe(underlinedBackground);
  });

  it('hides the header visually without leaving space for it', () => {
    renderGrid({ appearance: { header: 'hidden' } });

    const headerRowGroup = screen.getAllByRole('rowgroup')[0];
    expect(getComputedStyle(headerRowGroup).position).toBe('absolute');
    expect(getComputedStyle(headerRowGroup).overflow).toBe('hidden');
    expect(mockUseVirtualizer.mock.lastCall?.[0].scrollMargin).toBe(0);
  });
});
