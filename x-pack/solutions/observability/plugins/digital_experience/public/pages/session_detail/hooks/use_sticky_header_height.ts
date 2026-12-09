/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

const APP_HEADER_SELECTOR = '[data-test-subj="appHeader"]';

/**
 * The height of the page's header while it sticks to the top of the scrolling page, which what else
 * sticks must sit under; 0 when it doesn't stick, as when the layout pins it outside the page.
 */
export const useStickyHeaderHeight = (): number => {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const header = document.querySelector<HTMLElement>(APP_HEADER_SELECTOR);
    if (!header) {
      return;
    }
    const update = () =>
      setHeight(
        window.getComputedStyle(header).position === 'sticky'
          ? Math.round(header.getBoundingClientRect().height)
          : 0
      );
    update();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  return height;
};
