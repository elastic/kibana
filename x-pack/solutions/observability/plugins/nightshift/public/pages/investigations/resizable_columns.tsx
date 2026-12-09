/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import React, { useCallback, useState } from 'react';

/** No column can be dragged narrower than this. */
export const MIN_COLUMN_WIDTH = 80;

const read = (key: string): Record<string, number> => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? '{}') as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, number] =>
          typeof entry[1] === 'number' && entry[1] >= MIN_COLUMN_WIDTH
      )
    );
  } catch {
    return {};
  }
};

const write = (key: string, widths: Record<string, number>) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(widths));
  } catch {
    // Not remembered; resizing still works for this visit.
  }
};

/**
 * The widths a person dragged the columns to, by column id, remembered in localStorage. A column
 * with no entry keeps its default width.
 */
export const useColumnWidths = (storageKey: string) => {
  const [widths, setWidths] = useState(() => read(storageKey));
  const setWidth = useCallback(
    (id: string, width: number, persist: boolean) => {
      setWidths((current) => {
        const next = { ...current, [id]: Math.max(MIN_COLUMN_WIDTH, Math.round(width)) };
        if (persist) {
          write(storageKey, next);
        }
        return next;
      });
    },
    [storageKey]
  );
  const reset = useCallback(() => {
    setWidths({});
    write(storageKey, {});
  }, [storageKey]);
  return { widths, setWidth, reset, isCustomized: Object.keys(widths).length > 0 };
};

/**
 * A column header with a drag handle on its right edge. The width it starts from is the header's
 * own, so a column with no set width resizes from what it shows.
 */
export const ResizableHeader = ({
  id,
  label,
  onResize,
}: {
  id: string;
  label: string;
  onResize: (id: string, width: number, persist: boolean) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <span css={{ display: 'inline-flex', alignItems: 'center' }}>
      {label}
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        data-test-subj={`nightshiftColumnResize-${id}`}
        // The header is also the sort button: dragging must not sort.
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const header = (event.currentTarget as HTMLElement).closest('th');
          const startWidth = header?.getBoundingClientRect().width ?? MIN_COLUMN_WIDTH;
          const startX = event.clientX;
          const move = (moveEvent: PointerEvent) =>
            onResize(id, startWidth + moveEvent.clientX - startX, false);
          const up = (upEvent: PointerEvent) => {
            onResize(id, startWidth + upEvent.clientX - startX, true);
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        }}
        css={{
          position: 'absolute',
          insetBlock: 0,
          insetInlineEnd: 0,
          inlineSize: 8,
          cursor: 'col-resize',
          borderInlineEnd: `2px solid transparent`,
          '&:hover': { borderInlineEndColor: euiTheme.colors.primary },
        }}
      />
    </span>
  );
};
