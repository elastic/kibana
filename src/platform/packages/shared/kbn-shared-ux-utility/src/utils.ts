/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { MouseEvent } from 'react';

/**
 * Returns true if any modifier key is active on the event, false otherwise.
 */
export const hasActiveModifierKey = (event: MouseEvent): boolean => {
  return event.metaKey || event.altKey || event.ctrlKey || event.shiftKey;
};

export interface LinkClickProps<T extends Element = Element> {
  readonly href: string | undefined;
  readonly onClick: (event: MouseEvent<T>) => void;
}

/**
 * Makes an element with an href run onClick on plain left clicks, and keep native link behavior otherwise.
 */
export const getLinkClickProps = <T extends Element = Element>({
  href,
  onClick,
}: {
  readonly href?: string;
  readonly onClick: (event: MouseEvent<T>) => void;
}): LinkClickProps<T> => ({
  href,
  onClick: (event) => {
    if (event.defaultPrevented || event.button !== 0 || hasActiveModifierKey(event)) return;
    event.preventDefault();
    onClick(event);
  },
});

/**
 * Returns the closest anchor (`<a>`) element in the element parents (self included) up
 * to the given container (excluded), or undefined if none is found.
 */
export const getClosestLink = (
  element: HTMLElement | null | undefined,
  container?: HTMLElement
): HTMLAnchorElement | undefined => {
  let current = element;
  do {
    if (current?.tagName.toLowerCase() === 'a') {
      return current as HTMLAnchorElement;
    }
    const parent = current?.parentElement;
    if (!parent || parent === document.body || parent === container) {
      break;
    }
    current = parent;
  } while (parent || parent !== document.body || parent !== container);
  return undefined;
};
