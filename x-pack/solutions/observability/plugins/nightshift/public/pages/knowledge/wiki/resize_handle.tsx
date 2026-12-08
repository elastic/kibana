/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';

export const PANEL_MIN_WIDTH = 220;
export const PANEL_MAX_WIDTH = 480;
export const PANEL_DEFAULT_WIDTH = 260;
export const PANEL_WIDTH_KEY = 'nightshift.wiki.filterPanelWidth';
const KEY_STEP = 16;
const KEY_STEP_BIG = 48;

export const clampPanelWidth = (width: number): number =>
  Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, Math.round(width)));

const readWidth = (): number => {
  try {
    const stored = Number(window.localStorage.getItem(PANEL_WIDTH_KEY));
    return Number.isFinite(stored) && stored > 0 ? clampPanelWidth(stored) : PANEL_DEFAULT_WIDTH;
  } catch {
    return PANEL_DEFAULT_WIDTH;
  }
};

const writeWidth = (width: number) => {
  try {
    window.localStorage.setItem(PANEL_WIDTH_KEY, String(width));
  } catch {
    // Not remembered; the panel still resizes.
  }
};

/** The filter panel's width, kept between the minimum and maximum and remembered in the browser. */
export const usePanelWidth = () => {
  const [width, setWidthState] = useState(readWidth);
  const setWidth = useCallback((next: number) => {
    const clamped = clampPanelWidth(next);
    setWidthState(clamped);
    writeWidth(clamped);
  }, []);
  const reset = useCallback(() => setWidth(PANEL_DEFAULT_WIDTH), [setWidth]);
  return { width, setWidth, reset };
};

/**
 * A drag handle on the panel's right edge. It is a separator that can take focus: the arrow keys
 * resize it (Shift for bigger steps), Home and End go to the limits, and a double click resets it.
 */
export const ResizeHandle = ({
  width,
  onChange,
  onReset,
}: {
  width: number;
  onChange: (width: number) => void;
  onReset: () => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; width: number }>();

  useEffect(() => {
    if (!dragging) {
      return;
    }
    const move = (event: PointerEvent) =>
      start.current && onChange(start.current.width + event.clientX - start.current.x);
    const stop = () => setDragging(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
  }, [dragging, onChange]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={i18n.translate('xpack.nightshift.knowledge.filters.resize', {
        defaultMessage: 'Resize the filter panel',
      })}
      aria-valuemin={PANEL_MIN_WIDTH}
      aria-valuemax={PANEL_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      data-test-subj="nightshiftKnowledgeResizeHandle"
      onPointerDown={(event) => {
        start.current = { x: event.clientX, width };
        setDragging(true);
        event.preventDefault();
      }}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        const step = event.shiftKey ? KEY_STEP_BIG : KEY_STEP;
        const next =
          event.key === 'ArrowLeft'
            ? width - step
            : event.key === 'ArrowRight'
              ? width + step
              : event.key === 'Home'
                ? PANEL_MIN_WIDTH
                : event.key === 'End'
                  ? PANEL_MAX_WIDTH
                  : undefined;
        if (next !== undefined) {
          event.preventDefault();
          onChange(next);
        }
      }}
      className={css`
        flex: none;
        inline-size: 8px;
        margin-inline: -4px;
        cursor: col-resize;
        border-radius: 4px;
        position: relative;
        z-index: 1;
        touch-action: none;
        &::after {
          content: '';
          position: absolute;
          inset-block: 0;
          inset-inline: 3px;
          border-radius: 2px;
          background: ${dragging ? euiTheme.colors.primary : 'transparent'};
        }
        &:hover::after,
        &:focus-visible::after {
          background: ${euiTheme.colors.primary};
        }
        &:focus-visible {
          outline: none;
        }
      `}
    />
  );
};
