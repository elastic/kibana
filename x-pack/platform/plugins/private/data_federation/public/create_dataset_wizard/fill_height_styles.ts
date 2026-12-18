/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';

/**
 * The page is as tall as its content, up to the height of the application area below the
 * Kibana chrome. Past that, the wrappers shrink and the tables inside them scroll.
 *
 * The cap only limits the height the page prefers. Its overflow is visible, so when the content
 * cannot shrink to fit (a tiny viewport, a tall error prompt or AI panel), it runs past the cap
 * and the application scrolls, with no inner scrollbar.
 */
export const pageHeightCapStyles = css({
  display: 'flex',
  flexDirection: 'column',
  maxBlockSize: 'var(--kbn-application--content-height, 100vh)',
});

/** Lets a wrapper between the page and a scrolling table give up height at the height cap. */
export const shrinkableStyles = css({ minBlockSize: 0 });

/**
 * A flex column that takes the height of its content but can shrink below it when its parent hits
 * the height cap.
 *
 * A shrunk box does not clip its content: whatever inside it cannot shrink spills out of it, over
 * the siblings that follow it (the navigation buttons, for one). So a shrinkable box may only hold
 * a scrolling area, or sit last in its parent. Wrappers that also hold fixed content (an error
 * prompt, the 'Add field' row) use `passThroughStyles` instead.
 */
export const shrinkableColumnStyles = css([
  { display: 'flex', flexDirection: 'column', flexShrink: 1 },
  shrinkableStyles,
]);

/**
 * Removes a wrapper's own box, so its children are flex items of the wrapper's parent. A box with
 * `min-block-size: auto` would not shrink below the full height of its scrolling area, and one
 * with `min-block-size: 0` could be shrunk below its fixed children. Without boxes in between, the
 * scrolling area is the only item that shrinks, down to its minimum height, and the fixed items
 * keep their place in the column: past that point the column overflows into the page, which grows.
 */
export const passThroughStyles = css({ display: 'contents' });

/**
 * For an element, such as an `EuiSpacer` or an `EuiFlexGroup`, that is a flex item next to a
 * scrolling area and must keep its size. Spacers and rules have a set height, which is no
 * minimum, so they collapse first when they are left to shrink.
 */
export const fixedSizeStyles = css({ flexGrow: 0, flexShrink: 0 });

/**
 * Scroll container that is as tall as its content, and shrinks and scrolls once the page hits
 * the height cap.
 */
export const scrollAreaStyles = css({
  flex: '0 1 auto',
  minBlockSize: 0,
  overflow: 'auto',
});

const MIN_SCROLL_AREA_BLOCK_SIZE_PX = 120;
// A row is about 40px or more, so from this many rows on a list is taller than its minimum height.
// With fewer rows the minimum would add empty space under the list.
const MIN_ROWS_FOR_MIN_SCROLL_AREA_BLOCK_SIZE = 3;
const minScrollAreaStyles = css({ minBlockSize: `${MIN_SCROLL_AREA_BLOCK_SIZE_PX}px` });

/** Keeps a list of a few rows readable when the page gives its scroll area little height. */
export const getMinScrollAreaStyles = (rowCount: number) =>
  rowCount >= MIN_ROWS_FOR_MIN_SCROLL_AREA_BLOCK_SIZE ? minScrollAreaStyles : undefined;

/** The border is not part of the scrolled content, so it always marks where the area ends. */
export const scrollAreaBorderStyles = ({ euiTheme }: UseEuiTheme) =>
  css({ borderBlockEnd: euiTheme.border.thin });
