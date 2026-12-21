/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FocusEvent } from 'react';
import { useCallback, useMemo, useState } from 'react';

// Focus from a mouse click on a button should not keep an element active after the pointer leaves.
const isKeyboardFocus = (target: EventTarget): boolean => {
  try {
    return target instanceof Element && target.matches(':focus-visible');
  } catch {
    // Browsers that do not know the selector: treat every focus as keyboard focus.
    return true;
  }
};

/** Tracks whether an element is hovered or has keyboard focus inside it; spread `handlers` on it. */
export const useHoverOrFocus = () => {
  const [isHovering, setIsHovering] = useState(false);
  const [isFocused, setIsFocused] = useState(false);

  const handleBlur = useCallback((event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsFocused(false);
    }
  }, []);

  const handlers = useMemo(
    () => ({
      onMouseEnter: () => setIsHovering(true),
      onMouseLeave: () => setIsHovering(false),
      onFocus: (event: FocusEvent<HTMLElement>) => setIsFocused(isKeyboardFocus(event.target)),
      onBlur: handleBlur,
    }),
    [handleBlur]
  );

  return { isActive: isHovering || isFocused, handlers };
};
