/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import type { Space } from '@kbn/spaces-plugin/common';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';

interface ActiveSpace {
  isLoading: boolean;
  /** `undefined` after loading when there is no Spaces plugin or the lookup failed. */
  space: Space | undefined;
}

/** Looks up the active space once. */
export const useActiveSpace = (spaces?: SpacesPluginStart): ActiveSpace => {
  const [activeSpace, setActiveSpace] = useState<ActiveSpace>({
    isLoading: Boolean(spaces),
    space: undefined,
  });

  useEffect(() => {
    if (!spaces) return;
    let isCancelled = false;
    spaces
      .getActiveSpace()
      .then((space) => {
        if (!isCancelled) setActiveSpace({ isLoading: false, space });
      })
      .catch(() => {
        if (!isCancelled) setActiveSpace({ isLoading: false, space: undefined });
      });
    return () => {
      isCancelled = true;
    };
  }, [spaces]);

  return activeSpace;
};
