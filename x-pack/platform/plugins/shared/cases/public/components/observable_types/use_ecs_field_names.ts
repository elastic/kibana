/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

let ecsFieldNamesPromise: Promise<string[]> | undefined;

// Extraction keeps only string values from the flattened _source, and these field types do not hold one.
const UNEXTRACTABLE_ECS_TYPES: ReadonlySet<string> = new Set([
  'object',
  'nested',
  'flattened',
  'geo_point',
  'boolean',
  'long',
  'integer',
  'float',
  'double',
  'scaled_float',
]);

// @elastic/ecs is large, so it loads on demand and stays out of the page-load bundle.
const loadEcsFieldNames = (): Promise<string[]> => {
  if (ecsFieldNamesPromise === undefined) {
    ecsFieldNamesPromise = import('@elastic/ecs')
      .then(({ EcsFlat }) =>
        Object.entries(EcsFlat)
          .filter(([, { type }]) => !UNEXTRACTABLE_ECS_TYPES.has(type))
          .map(([name]) => name)
      )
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
