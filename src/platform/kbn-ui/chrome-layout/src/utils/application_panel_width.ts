/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useLayoutEffect, useState } from 'react';
import { APP_MAIN_SCROLL_CONTAINER_ID } from '../constants';

/**
 * Width of the whole application panel, including the application navigation slot. Unlike the
 * content width, it does not change when the application navigation is shown or hidden.
 */
export const useChromeApplicationPanelWidth = (): number | undefined => {
  const [width, setWidth] = useState<number>();

  useLayoutEffect(() => {
    const panel = document.getElementById(APP_MAIN_SCROLL_CONTAINER_ID)?.parentElement;
    if (!panel) {
      setWidth(undefined);
      return;
    }

    setWidth(panel.offsetWidth);

    const resizeObserver = new ResizeObserver(([entry]) => {
      setWidth(entry.borderBoxSize?.[0]?.inlineSize ?? panel.offsetWidth);
    });
    resizeObserver.observe(panel);

    return () => resizeObserver.disconnect();
  }, []);

  return width;
};
