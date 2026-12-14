/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RefObject } from 'react';
import { useEffect, useState } from 'react';
import { scrollContainerOf } from '../utils/journey_navigation';

/**
 * Whether a sticky element is stuck: the page has scrolled the empty element just above it (the
 * sentinel) past the line it sticks at. Watched with an intersection observer, so nothing runs as
 * the page scrolls between the two states.
 */
export const useIsStuck = (
  sentinel: RefObject<HTMLElement>,
  sticky: RefObject<HTMLElement>,
  /** Anything that moves the line the element sticks at, such as the height of a header above it. */
  stickyTopKey: number
): boolean => {
  const [isStuck, setIsStuck] = useState(false);

  useEffect(() => {
    const { current: marker } = sentinel;
    const { current: element } = sticky;
    if (!marker || !element || typeof IntersectionObserver === 'undefined') {
      return;
    }
    // The line it sticks at, below the headers that cover the top of the page.
    const stickyTop = parseFloat(window.getComputedStyle(element).top) || 0;
    const observer = new IntersectionObserver(
      ([entry]) => {
        // Out of the view above the line, not below the bottom of the page.
        const above = entry.boundingClientRect.top < (entry.rootBounds?.top ?? stickyTop);
        setIsStuck(!entry.isIntersecting && above);
      },
      { root: scrollContainerOf(marker), rootMargin: `${-Math.ceil(stickyTop)}px 0px 0px 0px` }
    );
    observer.observe(marker);
    return () => observer.disconnect();
  }, [sentinel, sticky, stickyTopKey]);

  return isStuck;
};
