/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMemo } from 'react';
import { useKiConnections } from '../../../hooks/use_ki_connections';
import { getErrorMessage } from '../../../utils/get_error_message';
import { getKiEdges } from '../graph/edges/get_ki_edges';
import type { DiscoveryEdge, DiscoveryFocus, DiscoveryLayout, KiNode } from '../types';
import type { DiscoveryGraphNotice } from './discovery_graph_notices';

const EMPTY_EDGES: DiscoveryEdge[] = [];
const EMPTY_NOTICES: DiscoveryGraphNotice[] = [];

const kiConnectionsErrorTitle = i18n.translate(
  'xpack.contextEngine.discoveryGraph.kiConnectionsErrorTitle',
  {
    defaultMessage: 'Unable to load connections for this Knowledge document',
  }
);

export interface UseDiscoveryKiEdgesResult {
  edges: DiscoveryEdge[];
  notices: DiscoveryGraphNotice[];
  isTruncated: boolean;
}

export const useDiscoveryKiEdges = ({
  aiIndexId,
  layout,
  kiNodes,
  focus,
  selectedKi,
}: {
  aiIndexId: string;
  layout: DiscoveryLayout;
  kiNodes: readonly KiNode[];
  focus: DiscoveryFocus;
  selectedKi: KiNode | undefined;
}): UseDiscoveryKiEdgesResult => {
  const { connections, error, isTruncated } = useKiConnections({
    aiIndexId,
    kiId: selectedKi?.ki.id ?? '',
    index: selectedKi?.ki.index ?? '',
    enabled: selectedKi !== undefined,
  });

  const edges = useMemo(() => {
    if (selectedKi === undefined || connections === undefined) {
      return EMPTY_EDGES;
    }
    return getKiEdges({
      source: selectedKi,
      connections,
      kiNodes,
      layout,
      focus,
    });
  }, [selectedKi, connections, kiNodes, layout, focus]);

  const notices = useMemo((): DiscoveryGraphNotice[] => {
    if (selectedKi === undefined || error === undefined) {
      return EMPTY_NOTICES;
    }
    return [
      {
        id: 'kiConnectionsError',
        severity: 'danger',
        'data-test-subj': 'contextDiscoveryGraphKiConnectionsError',
        title: kiConnectionsErrorTitle,
        body: getErrorMessage(error),
      },
    ];
  }, [selectedKi, error]);

  return { edges, notices, isTruncated };
};
