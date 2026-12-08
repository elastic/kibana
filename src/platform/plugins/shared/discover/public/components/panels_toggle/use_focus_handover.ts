/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Shared by controls that replace each other on screen. Tracks which of them asked for keyboard
 * focus to be handed over to the control shown in its place.
 */
export class FocusHandover {
  private requesterId?: symbol;

  public request(requesterId: symbol): void {
    this.requesterId = requesterId;
  }

  /**
   * Clears a pending request made by another control and returns whether there was one.
   */
  public claim(claimantId: symbol): boolean {
    if (!this.requesterId || this.requesterId === claimantId) {
      return false;
    }

    this.requesterId = undefined;

    return true;
  }
}

export interface FocusHandoverLink {
  handover: FocusHandover;
  /**
   * Whether the control is visible to the user. Mounted controls can be hidden, e.g. with
   * `visibility: hidden`, and cannot take focus until they are shown.
   */
  isShown: boolean;
}

export interface UseFocusHandoverResult<T extends HTMLElement> {
  ref: RefObject<T>;
  requestHandover: () => void;
}

/**
 * Hands keyboard focus over between linked controls: after one calls `requestHandover`, the next
 * linked control to be shown takes focus, whether it mounts or becomes visible while mounted.
 */
export const useFocusHandover = <T extends HTMLElement>(
  link?: FocusHandoverLink
): UseFocusHandoverResult<T> => {
  const ref = useRef<T>(null);
  const [controlId] = useState(() => Symbol('focusHandoverControl'));
  const handover = link?.handover;
  const isShown = Boolean(link?.isShown);

  const requestHandover = useCallback(() => {
    handover?.request(controlId);
  }, [controlId, handover]);

  useEffect(() => {
    const { current: element } = ref;

    if (isShown && element && handover?.claim(controlId)) {
      element.focus();
    }
  }, [controlId, handover, isShown]);

  return { ref, requestHandover };
};
