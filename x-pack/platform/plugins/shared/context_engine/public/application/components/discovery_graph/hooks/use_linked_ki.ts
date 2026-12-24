/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMemo } from 'react';
import { useKi } from '../../../hooks/use_ki';
import { getErrorMessage } from '../../../utils/get_error_message';
import type { DiscoveryGraphNotice } from '../graph/canvas/discovery_graph_notices';
import { getNodeId } from '../helpers';
import type { DiscoveryFocus, DiscoveryLayout } from '../types';

interface UseLinkedKiArgs {
  aiIndexId: string;
  /** The selected KI, only when the graph does not draw it. */
  kiId: string | undefined;
  layout: DiscoveryLayout;
  focus: DiscoveryFocus;
}

interface UseLinkedKiResult {
  /** The type node that holds the KI, when the graph draws that type. */
  linkedTypeId: string | undefined;
  notices: DiscoveryGraphNotice[];
}

/** Loads a selected KI that is not drawn to find its type, and reports when the graph can't show it. */
export const useLinkedKi = ({
  aiIndexId,
  kiId,
  layout,
  focus,
}: UseLinkedKiArgs): UseLinkedKiResult => {
  // The layout has only groups and types, so load the KI to learn which type to open.
  const { ki, error } = useKi({
    aiIndexId,
    kiId: kiId ?? '',
    enabled: kiId !== undefined,
  });

  const typeId = ki?.document.type === undefined ? undefined : getNodeId('type', ki.document.type);
  const linkedTypeId = typeId !== undefined && layout.byId.has(typeId) ? typeId : undefined;

  // Its type is not drawn, or is focused without it: only the first MAX_KI_PAGE_SIZE KIs are drawn.
  const isNotShown =
    ki !== undefined &&
    layout.nodes.length > 0 && // An empty layout is still loading.
    (linkedTypeId === undefined || linkedTypeId === focus);

  const notices = useMemo((): DiscoveryGraphNotice[] => {
    if (error !== undefined) {
      return [
        {
          id: 'linkedKiError',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphLinkedKiError',
          title: i18n.translate('xpack.contextEngine.discoveryGraph.linkedKiErrorTitle', {
            defaultMessage: 'Unable to load the selected Knowledge document',
          }),
          body: getErrorMessage(error),
        },
      ];
    }
    if (isNotShown) {
      return [
        {
          id: 'linkedKiNotShown',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphLinkedKiNotShown',
          title: i18n.translate('xpack.contextEngine.discoveryGraph.linkedKiNotShownTitle', {
            defaultMessage: 'The selected Knowledge document is not shown in the graph',
          }),
        },
      ];
    }
    return [];
  }, [error, isNotShown]);

  return { linkedTypeId, notices };
};
