/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiIcon } from '@elastic/eui';
import React, { useCallback, useMemo } from 'react';
import { useFetchSandboxConnectors } from '../../data/sandbox_connectors/use_fetch_sandbox_connectors';
import { useSourceResolver } from '../knowledge/wiki/sources';
import { mapSourceToConnector, sourceOptions } from './source_connectors';

/**
 * The connectors configured for Nightshift (the list the sandbox uses), for the Source filter and
 * for the logos on rows: stored source strings map to one of these, or to none.
 */
export const useConnectedSources = () => {
  const { data } = useFetchSandboxConnectors();
  const connectors = useMemo(() => data?.connectors ?? [], [data]);
  const resolve = useSourceResolver();
  const toConnector = useCallback(
    (source: string) => mapSourceToConnector(source, connectors)?.id,
    [connectors]
  );
  const optionsFor = useCallback(
    (rows: ReadonlyArray<{ connectors: string[] }>) =>
      sourceOptions(rows, connectors).map((option) => ({
        ...option,
        icon: <EuiIcon type={resolve(option.value).icon} size="s" aria-hidden />,
      })),
    [connectors, resolve]
  );
  return { toConnector, optionsFor, resolve };
};
