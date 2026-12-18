/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState, type RefObject } from 'react';

/** The height of an element, kept as it resizes; 0 until it is measured. */
export const useElementHeight = (element: RefObject<HTMLElement>): number => {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const target = element.current;
    if (!target) {
      return;
    }
    const update = () => setHeight(Math.round(target.getBoundingClientRect().height));
    update();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(update);
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);

  return height;
};
