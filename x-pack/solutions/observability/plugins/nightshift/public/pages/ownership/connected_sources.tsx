/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiIcon } from '@elastic/eui';
import React, { useCallback, useMemo } from 'react';
import { useFetchSandboxConnectors } from '../../data/sandbox_connectors/use_fetch_sandbox_connectors';
import { SEEN_IN_ELASTICSEARCH } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import { useSourceResolver, type ResolvedSource } from '../knowledge/wiki/sources';
import { mapSourceToConnector, sourceOptions } from './source_connectors';

export const DATA_SOURCE_NAME = i18n.translate('xpack.nightshift.ownershipPages.dataSource', {
  defaultMessage: 'Elasticsearch data',
});

/**
 * The connectors configured for Nightshift (the list the sandbox uses), for the Source filter and
 * for the logos on rows: stored source strings map to one of these, or to none.
 */
export const useConnectedSources = () => {
  const { data } = useFetchSandboxConnectors();
  const connectors = useMemo(() => data?.connectors ?? [], [data]);
  const resolveConnector = useSourceResolver();
  // Elasticsearch data is a source of its own beside the connectors: the data, not a system.
  const resolve = useCallback(
    (id: string): ResolvedSource =>
      id === SEEN_IN_ELASTICSEARCH
        ? { id, name: DATA_SOURCE_NAME, icon: 'logoElasticsearch' }
        : resolveConnector(id),
    [resolveConnector]
  );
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
