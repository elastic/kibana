/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FC, MouseEvent, TouchEvent, KeyboardEvent } from 'react';
import React, { useCallback, useRef } from 'react';
import { EuiResizableButton } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { layoutVar } from '@kbn/ui-chrome-layout';
import { css } from '@emotion/react';

const resizeButtonStyles = {
  // Spans the previous panel's right margin, so the button fills the gap between the two panels.
  button: css`
    margin-inline-start: calc(-1 * ${layoutVar('application.marginRight', '0px')});
    flex-shrink: 0;
  `,
};

const KEYBOARD_RESIZE_STEP = 10;

export interface PanelResizeHandleProps {
  width: number;
  setWidth: (width: number) => void;
  'aria-label': string;
  'data-test-subj': string;
}

/**
 * A resize handle placed on the left edge of a chrome panel, in the gap before it, to resize the
 * panel by dragging or using keyboard arrows.
 *
 * Designed for panels positioned on the right side of the viewport,
 * where dragging left increases width and dragging right decreases width.
 */
export const PanelResizeHandle: FC<PanelResizeHandleProps> = ({
  width: currentWidth,
  setWidth,
  'aria-label': ariaLabel,
  'data-test-subj': dataTestSubj,
}) => {
  const startXRef = useRef<number>(0);
  const startWidthRef = useRef<number>(0);

  const styles = useMemoCss(resizeButtonStyles);

  const handleMouseDown = useCallback(
    (e: MouseEvent) => {
      startXRef.current = e.clientX;
      startWidthRef.current = currentWidth;

      const handleMouseMove = (moveEvent: globalThis.MouseEvent) => {
        // Dragging left increases width, dragging right decreases (panel is on the right)
        const delta = startXRef.current - moveEvent.clientX;
        const newWidth = startWidthRef.current + delta;
        setWidth(newWidth);
      };

      const handleMouseUp = () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [currentWidth, setWidth]
  );

  const handleTouchStart = useCallback(
    (e: TouchEvent) => {
      const touch = e.touches[0];
      startXRef.current = touch.clientX;
      startWidthRef.current = currentWidth;

      const handleTouchMove = (moveEvent: globalThis.TouchEvent) => {
        const moveTouch = moveEvent.touches[0];
        const delta = startXRef.current - moveTouch.clientX;
        const newWidth = startWidthRef.current + delta;
        setWidth(newWidth);
      };

      const handleTouchEnd = () => {
        document.removeEventListener('touchmove', handleTouchMove);
        document.removeEventListener('touchend', handleTouchEnd);
      };

      document.addEventListener('touchmove', handleTouchMove);
      document.addEventListener('touchend', handleTouchEnd);
    },
    [currentWidth, setWidth]
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      let delta = 0;
      if (e.key === 'ArrowLeft') {
        delta = KEYBOARD_RESIZE_STEP; // Increase width
      } else if (e.key === 'ArrowRight') {
        delta = -KEYBOARD_RESIZE_STEP; // Decrease width
      }

      if (delta !== 0) {
        e.preventDefault();
        setWidth(currentWidth + delta);
      }
    },
    [currentWidth, setWidth]
  );

  return (
    <EuiResizableButton
      css={styles.button}
      isHorizontal
      accountForScrollbars="both"
      onMouseDown={handleMouseDown}
      onTouchStart={handleTouchStart}
      onKeyDown={handleKeyDown}
      data-test-subj={dataTestSubj}
      aria-label={ariaLabel}
    />
  );
};
