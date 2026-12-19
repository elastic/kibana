/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RefObject } from 'react';
import { useLayoutEffect, useState } from 'react';
import { getScrollContainer } from '@kbn/core-chrome-layout';

/**
 * Returns how far an element starts below the top of the page scroll container's content.
 */
export const useScrollMargin = (elementRef: RefObject<HTMLElement>): number => {
  const [scrollMargin, setScrollMargin] = useState(0);

  useLayoutEffect(() => {
    const scroller = getScrollContainer();

    const update = () => {
      const element = elementRef.current;
      if (!element) {
        return;
      }

      const next =
        element.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop;

      // Sub-pixel differences between two readings are noise, not a move.
      setScrollMargin((current) => (Math.abs(current - next) < 1 ? current : next));
    };

    update();
    // Content above the element can change height; the next scroll or resize picks that up.
    scroller.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);

    return () => {
      scroller.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [elementRef]);

  return scrollMargin;
};
