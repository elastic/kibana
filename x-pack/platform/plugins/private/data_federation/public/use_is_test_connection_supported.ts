/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import { useKibana } from '@kbn/kibana-react-plugin/public';

import type { DataFederationKibanaServices } from './types';

/** Whether the data source flyout can offer to test a connection; `false` until known. */
export const useIsTestConnectionSupported = (): boolean => {
  const {
    services: { dataSourcesClient },
  } = useKibana<DataFederationKibanaServices>();
  const [isSupported, setIsSupported] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    dataSourcesClient
      .isTestConnectionSupported({ signal: controller.signal })
      .then((supported) => {
        if (!controller.signal.aborted) {
          setIsSupported(supported);
        }
      })
      // Without an answer the flyout keeps the button hidden, which is the safe default.
      .catch(() => {});
    return () => {
      controller.abort();
    };
  }, [dataSourcesClient]);

  return isSupported;
};
