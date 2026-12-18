/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useRef, useState } from 'react';
import { LIST_ITEMS, type ScopeId } from './scopes_data';

/**
 * The state of the scopes explorer. `selected` is the layer that is "in focus" in the picture.
 *
 * - The notes flyout is open while the notes (`context`) or the list inside it (`focus`) is selected.
 *   Selecting the app or Kibana closes it.
 * - Nothing here knows about hotkeys or the DOM: the components that register the hotkeys call
 *   {@link ScopesExplorerState.closeNotes} and {@link ScopesExplorerState.move}.
 */
export interface ScopesExplorerState {
  selected: ScopeId;
  notesOpen: boolean;
  /** The highlighted row of the list. */
  activeItem: number;
  /** Whether the list's hotkeys listen on the whole page instead of on the list. */
  pageWide: boolean;
  select: (id: ScopeId) => void;
  /** Closes the flyout and puts the focus back in the app. */
  closeNotes: () => void;
  /** Moves the highlight, stopping at either end. Returns the row that is highlighted now. */
  move: (delta: 1 | -1) => number;
  setPageWide: (pageWide: boolean) => void;
}

export const useScopesExplorer = (): ScopesExplorerState => {
  const [selected, setSelected] = useState<ScopeId>('global');
  const [activeItem, setActiveItem] = useState(0);
  const [pageWide, setPageWide] = useState(false);
  // Hotkey handlers can run twice before React renders again, so the row is also kept in a ref.
  const activeItemRef = useRef(0);

  const closeNotes = useCallback(() => setSelected('app'), []);

  const move = useCallback((delta: 1 | -1) => {
    const next = Math.min(Math.max(activeItemRef.current + delta, 0), LIST_ITEMS.length - 1);
    activeItemRef.current = next;
    setActiveItem(next);
    return next;
  }, []);

  return {
    selected,
    notesOpen: selected === 'context' || selected === 'focus',
    activeItem,
    pageWide,
    select: setSelected,
    closeNotes,
    move,
    setPageWide,
  };
};
