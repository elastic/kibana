/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext, useLayoutEffect } from 'react';

/** Setter a page uses to take the app heading over, rendering its own header in its main column. */
export const AppHeadingHiddenContext = createContext<(isHidden: boolean) => void>(() => {});

/**
 * Hides the app heading while the calling page is mounted, for a page that renders its own header
 * beside its side nav (the nav card and the page card each have their own top).
 */
export const useHideAppHeading = (): void => {
  const setHidden = useContext(AppHeadingHiddenContext);

  useLayoutEffect(() => {
    setHidden(true);
    return () => setHidden(false);
  }, [setHidden]);
};
