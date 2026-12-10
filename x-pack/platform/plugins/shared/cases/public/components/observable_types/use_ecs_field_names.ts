/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

let ecsFieldNamesPromise: Promise<string[]> | undefined;

// @elastic/ecs is large, so it loads on demand and stays out of the page-load bundle.
const loadEcsFieldNames = (): Promise<string[]> => {
  if (ecsFieldNamesPromise === undefined) {
    ecsFieldNamesPromise = import('@elastic/ecs')
      .then(({ EcsFlat }) => Object.keys(EcsFlat))
      .catch(() => {
        ecsFieldNamesPromise = undefined;
        return [];
      });
  }
  return ecsFieldNamesPromise;
};

/** Returns the ECS field names, which load the first time `load` is called. */
export const useEcsFieldNames = (): {
  ecsFieldNames: readonly string[];
  isLoading: boolean;
  load: () => void;
} => {
  const [ecsFieldNames, setEcsFieldNames] = useState<readonly string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const isMounted = useRef(true);

  useEffect(
    () => () => {
      isMounted.current = false;
    },
    []
  );

  const load = useCallback(() => {
    if (ecsFieldNames.length > 0) {
      return;
    }
    setIsLoading(true);
    loadEcsFieldNames().then((names) => {
      if (isMounted.current) {
        setEcsFieldNames(names);
        setIsLoading(false);
      }
    });
  }, [ecsFieldNames.length]);

  return { ecsFieldNames, isLoading, load };
};
