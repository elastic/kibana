/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

// Room left under the content for the wizard navigation buttons, so the whole step fits on screen.
const VIEWPORT_BOTTOM_RESERVED = 120;
const MIN_SCROLL_HEIGHT = 200;

const getScrollParent = (element: HTMLElement): HTMLElement | null => {
  let parent = element.parentElement;
  while (parent) {
    const { overflowY } = window.getComputedStyle(parent);
    if (overflowY === 'auto' || overflowY === 'scroll') return parent;
    parent = parent.parentElement;
  }
  return null;
};

/**
 * Measures how much height is left below the referenced element in its scroll area, so the
 * element can scroll internally while the whole wizard step still fits on screen.
 */
export const useAvailableScrollHeight = <T extends HTMLElement>(
  maxHeight: number
): { ref: RefObject<T>; height: number } => {
  const ref = useRef<T>(null);
  const [height, setHeight] = useState(maxHeight);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const scrollParent = getScrollParent(element);

    // Measured against the scroll position at the top of the area, so scrolling doesn't change it.
    const updateHeight = () => {
      const { top } = element.getBoundingClientRect();
      const parentRect = scrollParent?.getBoundingClientRect();
      const offsetInArea = parentRect
        ? top - parentRect.top + (scrollParent?.scrollTop ?? 0)
        : top + window.scrollY;
      const areaHeight = parentRect
        ? Math.min(scrollParent?.clientHeight ?? 0, window.innerHeight - parentRect.top)
        : window.innerHeight;
      const space = areaHeight - offsetInArea - VIEWPORT_BOTTOM_RESERVED;
      setHeight(Math.min(maxHeight, Math.max(MIN_SCROLL_HEIGHT, space)));
    };

    updateHeight();
    window.addEventListener('resize', updateHeight);
    const resizeObserver = new ResizeObserver(updateHeight);
    resizeObserver.observe(scrollParent ?? document.body);
    return () => {
      window.removeEventListener('resize', updateHeight);
      resizeObserver.disconnect();
    };
  }, [maxHeight]);

  return { ref, height };
};
