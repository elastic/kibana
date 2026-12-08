/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

/**
 * True once `isActive` has been true for `delayMs`, and false as soon as it is not. It keeps a
 * state that only lasts a moment, such as a fast load, from flashing on screen.
 */
export const useDelayedVisible = (isActive: boolean, delayMs: number): boolean => {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (!isActive) {
      setIsVisible(false);
      return;
    }
    const timeout = setTimeout(() => setIsVisible(true), delayMs);
    return () => clearTimeout(timeout);
  }, [isActive, delayMs]);

  return isActive && isVisible;
};
