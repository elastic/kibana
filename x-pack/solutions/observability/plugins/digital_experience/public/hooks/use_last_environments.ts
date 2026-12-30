/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

/** A loaded tab's application and the environments it reported. */
interface TabOptions<Options> {
  serviceName: string;
  environments: string[];
  filterOptions?: Options;
}

/** Keep picker values selectable while the next request loads, but never across applications. */
export const useLastTabOptions = <Options>(
  serviceName: string,
  response: TabOptions<Options> | undefined
): TabOptions<Options> | undefined => {
  const [lastLoaded, setLastLoaded] = useState<TabOptions<Options>>();

  useEffect(() => {
    if (response) {
      setLastLoaded({
        serviceName: response.serviceName,
        environments: response.environments,
        filterOptions: response.filterOptions,
      });
    }
  }, [response]);

  if (response?.serviceName === serviceName) {
    return response;
  }
  return lastLoaded?.serviceName === serviceName ? lastLoaded : undefined;
};

export const useLastEnvironments = (
  serviceName: string,
  response: { serviceName: string; environments: string[] } | undefined
): string[] | undefined => useLastTabOptions(serviceName, response)?.environments;
