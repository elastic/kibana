/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode, RefObject } from 'react';
import { Component } from 'react';
import type { ResizableLayoutMode } from '../types';

export interface RestoreFocusOnModeChangeProps {
  mode: ResizableLayoutMode;
  /** Root element of the rendered panels; only focus inside it is restored */
  containerRef: RefObject<HTMLElement>;
  children: ReactNode;
}

type FocusSnapshot = HTMLElement | null;

const isFocusLost = (): boolean => {
  const { activeElement } = document;

  return !activeElement || activeElement === document.body;
};

/**
 * Restores focus lost when a mode change moves panel content (e.g. a reverse portal) to a new container.
 *
 * Switching between static and resizable modes swaps the panel containers. Portal content is not
 * remounted, but its DOM node is detached and re-attached, which drops focus to the body. The focused
 * element has to be read right before React commits these DOM changes, which only
 * `getSnapshotBeforeUpdate` allows: function components have no equivalent lifecycle.
 */
export class RestoreFocusOnModeChange extends Component<
  RestoreFocusOnModeChangeProps,
  Record<string, never>,
  FocusSnapshot
> {
  getSnapshotBeforeUpdate(prevProps: RestoreFocusOnModeChangeProps): FocusSnapshot {
    const { mode, containerRef } = this.props;
    const { activeElement } = document;

    if (prevProps.mode === mode || !(activeElement instanceof HTMLElement)) {
      return null;
    }

    return containerRef.current?.contains(activeElement) ? activeElement : null;
  }

  componentDidUpdate(
    _prevProps: RestoreFocusOnModeChangeProps,
    _prevState: Record<string, never>,
    focusedElement: FocusSnapshot
  ): void {
    // only restore focus that the mode change dropped, never take it from another element
    if (focusedElement?.isConnected && isFocusLost()) {
      focusedElement.focus({ preventScroll: true });
    }
  }

  render(): ReactNode {
    return this.props.children;
  }
}
