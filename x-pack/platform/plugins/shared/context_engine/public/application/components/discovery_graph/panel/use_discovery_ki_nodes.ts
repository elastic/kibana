/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useMemo } from 'react';
import { MAX_KI_PAGE_SIZE } from '../../../../../common/constants';
import { useListKi } from '../../../hooks/use_list_ki';
import { getErrorMessage } from '../../../utils/get_error_message';
import { packKiLayout } from '../graph/layout/pack_layout';
import { useDiscoveryGraphSettings } from '../settings/settings_context';
import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode } from '../types';
import type { DiscoveryGraphNotice } from './discovery_graph_notices';

const kiListLoadErrorTitle = i18n.translate(
  'xpack.contextEngine.discoveryGraph.kiListLoadErrorTitle',
  {
    defaultMessage: 'Unable to load Knowledge documents for this type',
  }
);

interface UseDiscoveryKiNodesResult {
  kiNodes: DiscoveryNode[];
  isPending: boolean;
  notices: DiscoveryGraphNotice[];
}

export const useDiscoveryKiNodes = (
  aiIndexId: string,
  layout: DiscoveryLayout,
  focus: DiscoveryFocus
): UseDiscoveryKiNodesResult => {
  const { settings } = useDiscoveryGraphSettings();
  const focusNode = focus === undefined ? undefined : layout.byId.get(focus);
  const typeNode = focusNode?.level === 'type' ? focusNode : undefined;

  const { kis, total, error, isLoading, isPreviousData } = useListKi({
    aiIndexId,
    type: typeNode?.key,
    size: MAX_KI_PAGE_SIZE,
    enabled: typeNode !== undefined,
  });

  const isPending = typeNode !== undefined && (isLoading || isPreviousData);
  const isCapped = typeNode !== undefined && total > MAX_KI_PAGE_SIZE;

  const kiNodes = useMemo(() => {
    if (typeNode === undefined || isPending) {
      return [];
    }
    return packKiLayout(typeNode, kis, {
      layout: settings.layout,
      geometry: settings.geometry,
    });
  }, [typeNode, isPending, kis, settings.layout, settings.geometry]);

  const notices = useMemo((): DiscoveryGraphNotice[] => {
    const next: DiscoveryGraphNotice[] = [];

    if (error !== undefined) {
      next.push({
        id: 'kiListError',
        severity: 'danger',
        'data-test-subj': 'contextDiscoveryGraphKiListError',
        title: kiListLoadErrorTitle,
        body: getErrorMessage(error),
      });
    }

    if (isCapped) {
      next.push({
        id: 'kiListCap',
        severity: 'warning',
        'data-test-subj': 'contextDiscoveryGraphKiListCap',
        title: i18n.translate('xpack.contextEngine.discoveryGraph.showingPartialList', {
          defaultMessage: 'Showing {shown, number} of {total, number} Knowledge documents',
          values: { shown: MAX_KI_PAGE_SIZE, total },
        }),
      });
    }

    return next;
  }, [error, isCapped, total]);

  return {
    kiNodes,
    isPending,
    notices,
  };
};
