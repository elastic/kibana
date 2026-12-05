/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useRef } from 'react';
import { css } from '@emotion/react';
import { useEuiTheme } from '@elastic/eui';
import { LAYER_RECTS, toPercentRect } from './scopes_geometry';
import { SCOPE_ORDER, type ScopeId } from './scopes_data';

const LABELS: Record<ScopeId, { open: string; closed?: string }> = {
  global: { open: 'Kibana, where global hotkeys live' },
  app: { open: 'The app, where app hotkeys live' },
  context: { open: 'Notes flyout, where context hotkeys live', closed: 'Open the notes flyout' },
  focus: { open: 'Results list, where focus hotkeys live. J and K move the selection' },
};

/**
 * The HTML that sits on top of the SVG and takes the focus. An SVG shape cannot be a hotkey `target`
 * (it has to be an `HTMLElement`) and is a poor Tab stop, so each layer gets a real element laid over
 * its box. The SVG only draws.
 *
 * - Tab visits the layers from the outside in. The list only exists while the flyout is open.
 * - Enter, Space or a click selects a layer. Focus alone selects nothing, so tabbing past the notes
 *   does not open them.
 * - When the selection changes, the focus follows it, so closing the flyout with a hotkey leaves the
 *   focus on the app.
 */
export const LayerHitAreas = ({
  selected,
  notesOpen,
  onSelect,
  onListElement,
}: {
  selected: ScopeId;
  notesOpen: boolean;
  onSelect: (id: ScopeId) => void;
  /** Called with the list's element once it exists, and with `null` when it goes away. */
  onListElement: (element: HTMLDivElement | null) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const elements = useRef<Partial<Record<ScopeId, HTMLDivElement | null>>>({});
  const isFirstRender = useRef(true);

  useEffect(() => {
    // Not on the first render: that would take the focus when the page loads.
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    elements.current[selected]?.focus();
  }, [selected]);

  const setListElement = useCallback(
    (element: HTMLDivElement | null) => {
      elements.current.focus = element;
      onListElement(element);
    },
    [onListElement]
  );

  const hitArea = css({
    position: 'absolute',
    borderRadius: 12,
    cursor: 'pointer',
    '&:focus-visible': {
      outline: `${euiTheme.border.width.thick} solid ${euiTheme.colors.primary}`,
      outlineOffset: 2,
    },
  });

  return (
    <>
      {SCOPE_ORDER.filter((id) => id !== 'focus' || notesOpen).map((id) => (
        <div
          key={id}
          ref={
            id === 'focus'
              ? setListElement
              : (element) => {
                  elements.current[id] = element;
                }
          }
          css={hitArea}
          style={toPercentRect(LAYER_RECTS[id])}
          role="button"
          tabIndex={0}
          aria-label={id === 'context' && !notesOpen ? LABELS.context.closed : LABELS[id].open}
          aria-pressed={selected === id}
          data-test-subj={`hotkeysExamplesLayer-${id}`}
          onClick={() => onSelect(id)}
          onKeyDown={(event) => {
            // Only when the layer itself has the focus: the keys are also pressed inside it.
            if (
              event.target === event.currentTarget &&
              (event.key === 'Enter' || event.key === ' ')
            ) {
              event.preventDefault();
              onSelect(id);
            }
          }}
        />
      ))}
    </>
  );
};
