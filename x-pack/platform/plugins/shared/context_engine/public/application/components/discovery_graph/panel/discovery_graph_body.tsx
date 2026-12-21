/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useCallback, useMemo, useState } from 'react';
import { MAX_TYPES_PER_GROUP } from '../constants';
import { DiscoveryGraphCanvas } from '../graph/canvas/graph_canvas';
import { DiscoveryHoverCardProvider } from '../graph/canvas/hover_card/discovery_hover_card_provider';
import { getFocusPath } from '../graph/focus/focus';
import { applyKiSelectionDimming } from '../graph/focus/apply_ki_selection_dimming';
import { getRenderedNodes } from '../graph/focus/get_rendered_nodes';
import type { DiscoveryEdge, DiscoveryLayout } from '../types';
import { DiscoveryBreadcrumbs } from './discovery_breadcrumbs';
import { DiscoveryGraphNotices } from './discovery_graph_notices';
import type { DiscoveryGraphNotice } from './discovery_graph_notices';
import { useDiscoveryFocus } from './use_discovery_focus';
import { useDiscoveryKiEdges } from './use_discovery_ki_edges';
import { useDiscoveryKiNodes } from './use_discovery_ki_nodes';
import { useSelectedKiNode } from './use_selected_ki_node';

const EMPTY_DISCOVERY_GRAPH_NOTICES: readonly DiscoveryGraphNotice[] = [];

interface DiscoveryGraphBodyProps {
  aiIndexId: string;
  layout: DiscoveryLayout;
  notices?: readonly DiscoveryGraphNotice[];
}

export const DiscoveryGraphBody = ({
  aiIndexId,
  layout,
  notices = EMPTY_DISCOVERY_GRAPH_NOTICES,
}: DiscoveryGraphBodyProps): React.ReactElement => {
  const { focus, goToFocus, focusUp, revealFromViewport } = useDiscoveryFocus(layout);

  const { kiNodes, isPending, notices: kiNotices } = useDiscoveryKiNodes(aiIndexId, layout, focus);

  const { selectedKi, selectKi, deselectKi } = useSelectedKiNode(kiNodes, isPending);

  const renderedNodes = useMemo(
    () => getRenderedNodes({ layout, kiNodes, focus, selectedKiId: selectedKi?.id }),
    [kiNodes, layout, focus, selectedKi?.id]
  );

  const { edges, notices: edgeNotices } = useDiscoveryKiEdges({
    aiIndexId,
    layout,
    renderedNodes,
    selectedKi,
  });

  const canvasNodes = useMemo(
    () =>
      applyKiSelectionDimming({
        renderedNodes,
        edges,
        selectedKiId: selectedKi?.id,
      }),
    [renderedNodes, edges, selectedKi?.id]
  );

  const handleEdgeNavigate = useCallback(
    ({ destination: { focusId, kiNodeId } }: DiscoveryEdge) => {
      if (focusId !== focus) {
        goToFocus(focusId);
      }
      if (kiNodeId !== undefined) {
        selectKi(kiNodeId);
      }
    },
    [focus, goToFocus, selectKi]
  );

  const typesCappedNotices = useMemo((): DiscoveryGraphNotice[] => {
    const group = getFocusPath(layout, focus).find(({ level }) => level === 'group');
    if (group === undefined) {
      return [];
    }
    const typeCount = layout.nodes.filter(({ parentId }) => parentId === group.id).length;
    if (typeCount < MAX_TYPES_PER_GROUP) {
      return [];
    }
    return [
      {
        id: 'typesCapped',
        severity: 'warning',
        'data-test-subj': 'contextDiscoveryGraphTypesCapped',
        title: i18n.translate('xpack.contextEngine.discoveryGraph.typesCappedTitle', {
          defaultMessage:
            'Displaying only the {shown, number} largest Knowledge document types for {group}',
          values: { shown: MAX_TYPES_PER_GROUP, group: group.label },
        }),
      },
    ];
  }, [layout, focus]);

  const [hoverCardNotices, setHoverCardNotices] = useState<readonly DiscoveryGraphNotice[]>(
    EMPTY_DISCOVERY_GRAPH_NOTICES
  );

  const mergedNotices = useMemo(
    () => [...notices, ...typesCappedNotices, ...kiNotices, ...edgeNotices, ...hoverCardNotices],
    [notices, typesCappedNotices, kiNotices, edgeNotices, hoverCardNotices]
  );

  return (
    <DiscoveryHoverCardProvider
      aiIndexId={aiIndexId}
      layout={layout}
      kiNodes={kiNodes}
      onNoticesChange={setHoverCardNotices}
    >
      <DiscoveryGraphCanvas
        renderedNodes={canvasNodes}
        edges={edges}
        isLoading={isPending}
        canFocusUp={focus !== undefined}
        onFocusChange={goToFocus}
        onFocusUp={focusUp}
        onUserMove={revealFromViewport}
        onKiSelect={selectKi}
        onKiDeselect={deselectKi}
        onEdgeNavigate={handleEdgeNavigate}
        breadcrumbs={
          <DiscoveryBreadcrumbs layout={layout} focus={focus} onFocusChange={goToFocus} />
        }
        notices={<DiscoveryGraphNotices notices={mergedNotices} />}
      />
    </DiscoveryHoverCardProvider>
  );
};
