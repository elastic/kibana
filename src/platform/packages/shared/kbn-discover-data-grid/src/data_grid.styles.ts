/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
import { euiFontSize, euiScreenReaderOnly, mathWithUnits } from '@elastic/eui';

import {
  DATA_GRID_COLUMNS_PROPERTY,
  DATA_GRID_INLINE_SIZE_PROPERTY,
} from './use_data_grid_column_layout';
import {
  ROOM_ABOVE_ATTRIBUTE,
  ROWS_OVER_HEADER_ATTRIBUTE,
} from './use_data_grid_first_row_tab_room';

export const DEFAULT_DATA_GRID_ROW_HEIGHT = 34;

export const CELL_PADDING_PROPERTY = '--kbn-data-grid-cell-padding';
const LINE_HEIGHT_PROPERTY = '--kbn-data-grid-line-height';
const REVEAL_PROPERTY = '--kbn-data-grid-reveal';
/** A CSS value that is 1 inside a hovered row or a cell with focus within, and 0 elsewhere. */
export const DATA_GRID_REVEAL = `var(${REVEAL_PROPERTY})`;

/**
 * How far a cell's actions tab reaches above its cell: its buttons and its borders, less the bottom
 * border, which overlaps the cell's outline.
 */
export const getCellActionsTabOverhang = ({ euiTheme }: UseEuiTheme): string =>
  mathWithUnits(
    [euiTheme.size.base, euiTheme.size.xs, euiTheme.border.width.thin],
    (base, xs, thin) => base + xs + thin
  );

export const getDataGridStyles = (themeContext: UseEuiTheme) => {
  const { euiTheme } = themeContext;
  const cellPadding = `var(${CELL_PADDING_PROPERTY})`;
  const cellActionsTabOverhang = getCellActionsTabOverhang(themeContext);
  const cellOutlineBorderRadius = mathWithUnits(euiTheme.border.radius.inline, (size) => size / 2);
  const rowBorder = `${euiTheme.border.width.thin} solid ${euiTheme.components.dataGridBorderColor}`;
  const fontSizeS = euiFontSize(themeContext, 'xs');
  const fontSizeM = {
    fontSize: euiFontSize(themeContext, 's').fontSize,
    lineHeight: euiFontSize(themeContext, 'm').lineHeight,
  };

  const cell = css({
    position: 'relative',
    boxSizing: 'border-box',
    minInlineSize: 0,
    minBlockSize: `calc(var(${LINE_HEIGHT_PROPERTY}) + ${cellPadding} * 2)`,
    padding: cellPadding,
    // Scrolling the cell into view, as focusing it does, leaves room above it for its actions tab.
    scrollMarginBlockStart: cellActionsTabOverhang,
    overflowWrap: 'break-word',
    whiteSpace: 'pre-wrap',
    '&:focus': {
      outline: 'none',
    },
    '&:focus-within': {
      [REVEAL_PROPERTY]: '1',
    },
    '&:focus::after': {
      content: '""',
      position: 'absolute',
      zIndex: 3,
      pointerEvents: 'none',
      inset: 0,
      border: `${euiTheme.border.width.thick} solid ${euiTheme.components.dataGridRowBorderActive}`,
      borderRadius: cellOutlineBorderRadius,
    },
    '&:hover:not(:focus)::after': {
      content: '""',
      position: 'absolute',
      zIndex: 2,
      pointerEvents: 'none',
      inset: 0,
      border: `${euiTheme.border.width.thick} solid ${euiTheme.components.dataGridRowBorderHover}`,
      borderRadius: cellOutlineBorderRadius,
    },
  });

  return {
    tabGuard: css(euiScreenReaderOnly()),
    fillViewport: css({
      blockSize: '100%',
      // A container without a height of its own would let the grid grow with its rows and mount
      // all of them; the screen height keeps the number of mounted rows bounded.
      maxBlockSize: '100dvh',
    }),
    grid: css({
      position: 'relative',
      overflow: 'auto',
      overflowAnchor: 'none',
      minBlockSize: 0,
      color: euiTheme.colors.textParagraph,
      backgroundColor: euiTheme.components.dataGridRowBackground,
      fontFamily: euiTheme.font.family,
      '&:focus-visible': {
        outline: `${euiTheme.focus.width} solid ${euiTheme.colors.primary}`,
        outlineOffset: `calc(-1 * ${euiTheme.focus.width})`,
      },
      // Room above the first row for its actions tab, borrowed from above the grid: the negative
      // margin keeps the grid in place, and the background stays below the room. Under content-box
      // sizing, the room comes on top of the grid's height, so its rows fit as they do without it.
      [`&[${ROOM_ABOVE_ATTRIBUTE}]`]: {
        boxSizing: 'content-box',
        paddingBlockStart: cellActionsTabOverhang,
        marginBlockStart: `calc(-1 * ${cellActionsTabOverhang})`,
        backgroundClip: 'content-box',
        zIndex: 1,
      },
    }),
    cellPadding: {
      s: css({ [CELL_PADDING_PROPERTY]: euiTheme.size.xs }),
      m: css({ [CELL_PADDING_PROPERTY]: mathWithUnits(euiTheme.size.m, (size) => size / 2) }),
      l: css({ [CELL_PADDING_PROPERTY]: euiTheme.size.s }),
    },
    fontSize: {
      s: css({ ...fontSizeS, [LINE_HEIGHT_PROPERTY]: fontSizeS.lineHeight }),
      m: css({ ...fontSizeM, [LINE_HEIGHT_PROPERTY]: fontSizeM.lineHeight }),
    },
    headerRowGroup: css({
      position: 'sticky',
      insetBlockStart: 0,
      zIndex: 1,
      minInlineSize: `var(${DATA_GRID_INLINE_SIZE_PROPERTY})`,
    }),
    // Hides the header visually but keeps its column names, counts and indexes for assistive
    // technology. Its height is not observed, so the rows start at the top of the viewport.
    hiddenHeaderRowGroup: css(euiScreenReaderOnly()),
    headerRow: css({
      display: 'grid',
      gridTemplateColumns: `var(${DATA_GRID_COLUMNS_PROPERTY})`,
      backgroundColor: euiTheme.colors.emptyShade,
    }),
    headerRowUnderline: css({ borderBlockEnd: euiTheme.border.thin }),
    headerRowShade: css({ backgroundColor: euiTheme.colors.lightestShade }),
    headerCell: css({
      position: 'relative',
      display: 'flex',
      alignItems: 'center',
      boxSizing: 'border-box',
      minInlineSize: 0,
      minBlockSize: euiTheme.size.xl,
      padding: cellPadding,
      overflow: 'hidden',
      fontWeight: euiTheme.font.weight.bold,
      userSelect: 'none',
    }),
    headerContent: css({
      flex: '1 1 auto',
      minInlineSize: 0,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    }),
    // A pointer-only hit area at the inline end of a header cell, with a line that shows while it is
    // hovered or dragged.
    resizeHandle: css({
      position: 'absolute',
      insetBlock: 0,
      insetInlineEnd: 0,
      zIndex: 2,
      inlineSize: euiTheme.size.m,
      cursor: 'col-resize',
      touchAction: 'none',
      '&::after': {
        content: '""',
        position: 'absolute',
        insetBlock: 0,
        insetInlineEnd: 0,
        inlineSize: mathWithUnits(
          [euiTheme.border.width.thin, euiTheme.border.width.thick],
          (thin, thick) => thin + thick
        ),
        backgroundColor: euiTheme.colors.primary,
        opacity: 0,
      },
      '&:hover::after, &:active::after': {
        opacity: 1,
      },
    }),
    // Starts above the first row by the reach of the row's actions tab, so that its clip leaves room
    // for the tab, over the header or in the room above a grid without a visible header.
    virtualCanvas: css({
      position: 'relative',
      boxSizing: 'content-box',
      inlineSize: '100%',
      minInlineSize: `var(${DATA_GRID_INLINE_SIZE_PROPERTY})`,
      paddingBlockStart: cellActionsTabOverhang,
      marginBlockStart: `calc(-1 * ${cellActionsTabOverhang})`,
      overflowY: 'clip',
      '& > [role="row"]': {
        insetBlockStart: cellActionsTabOverhang,
      },
    }),
    // The virtualizer moves each row from the top of the canvas with a transform, which makes each
    // row paint above or below the sticky header as a whole. While the grid is scrolled to the very
    // top, no row is under the header, so the rows paint above it, and the first row's actions tab
    // shows over it.
    row: css({
      position: 'absolute',
      insetBlockStart: 0,
      insetInlineStart: 0,
      display: 'grid',
      gridTemplateColumns: `var(${DATA_GRID_COLUMNS_PROPERTY})`,
      boxSizing: 'border-box',
      inlineSize: '100%',
      backgroundColor: euiTheme.components.dataGridRowBackground,
      [REVEAL_PROPERTY]: '0',
      '&:hover': {
        [REVEAL_PROPERTY]: '1',
      },
      [`[${ROWS_OVER_HEADER_ATTRIBUTE}] > [role="rowgroup"] > &`]: {
        zIndex: 2,
      },
    }),
    // Lines separate rows, so none is drawn above the first row or below the last one.
    rowBorder: css({
      borderBlockStart: rowBorder,
      '&[data-index="0"]': {
        borderBlockStart: 'none',
      },
    }),
    rowStripes: css({
      '&[data-striped="true"]': {
        backgroundColor: euiTheme.components.dataGridRowStripesBackgroundStriped,
      },
    }),
    rowHover: css({
      '&:hover': {
        backgroundColor: euiTheme.components.dataGridRowBackground,
        backgroundImage: `linear-gradient(${euiTheme.components.dataGridRowBackgroundHover}, ${euiTheme.components.dataGridRowBackgroundHover})`,
      },
    }),
    rowStripesHover: css({
      '&[data-striped="true"]:hover': {
        backgroundColor: euiTheme.components.dataGridRowStripesBackgroundStripedHover,
        backgroundImage: 'none',
      },
    }),
    cell,
    // A control column is as wide as its controls need, so its cells center them without padding.
    // A control is centered in the height of one padded line at the top of the cell, so it lines up
    // with the row's first line and does not make a one-line row taller.
    controlCell: css(cell, {
      display: 'grid',
      gridTemplateRows: `minmax(calc(var(${LINE_HEIGHT_PROPERTY}) + ${cellPadding} * 2), auto)`,
      alignContent: 'start',
      placeItems: 'center',
      padding: 0,
    }),
  };
};
