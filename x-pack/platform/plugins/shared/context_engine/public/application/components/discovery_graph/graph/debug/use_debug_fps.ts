/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

const FPS_REPORT_INTERVAL_MS = 500;

/** Rolling average FPS, updated about twice per second via rAF. */
export const useDebugFps = (): number => {
  const [fps, setFps] = useState(0);

  useEffect(() => {
    let frameCount = 0;
    let windowStart = performance.now();
    let animationFrameId = 0;

    const onFrame = (timestamp: number): void => {
      frameCount += 1;
      const elapsed = timestamp - windowStart;
      if (elapsed >= FPS_REPORT_INTERVAL_MS) {
        setFps(Math.round((frameCount * 1000) / elapsed));
        frameCount = 0;
        windowStart = timestamp;
      }
      animationFrameId = requestAnimationFrame(onFrame);
    };

    animationFrameId = requestAnimationFrame(onFrame);

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, []);

  return fps;
};
