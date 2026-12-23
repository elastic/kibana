/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useCallback, useMemo, useState } from 'react';
import { MAX_TYPES_PER_GROUP } from './constants';
import { DiscoveryDetailsPanel } from './details/discovery_details_panel';
import { DiscoveryBreadcrumbs } from './graph/canvas/discovery_breadcrumbs';
import { DiscoveryGraphCanvas } from './graph/canvas/graph_canvas';
import { DiscoveryGraphNotices } from './graph/canvas/discovery_graph_notices';
import type { DiscoveryGraphNotice } from './graph/canvas/discovery_graph_notices';
import { DiscoveryHoverCardProvider } from './graph/canvas/hover_card/discovery_hover_card_provider';
import { getFocusPath } from './graph/focus/focus';
import { getRenderedNodes } from './graph/focus/get_rendered_nodes';
import { useDiscoveryFocus } from './hooks/use_discovery_focus';
import { useDiscoveryKiEdges } from './hooks/use_discovery_ki_edges';
import { useDiscoveryKiNodes } from './hooks/use_discovery_ki_nodes';
import { useSelectedKiNode } from './hooks/use_selected_ki_node';
import { SidePanelLayout } from './side_panel_layout';
import type { DiscoveryEdge, DiscoveryLayout } from './types';

const EMPTY_DISCOVERY_GRAPH_NOTICES: readonly DiscoveryGraphNotice[] = [];

const detailsAriaLabel = i18n.translate(
  'xpack.contextEngine.discoveryGraph.details.panelAriaLabel',
  { defaultMessage: 'Details' }
);

export interface DiscoveryGraphExplorerProps {
  aiIndexId: string;
  layout: DiscoveryLayout;
  isLoading?: boolean;
  notices?: readonly DiscoveryGraphNotice[];
}

export const DiscoveryGraphExplorer = ({
  aiIndexId,
  layout,
  isLoading = false,
  notices = EMPTY_DISCOVERY_GRAPH_NOTICES,
}: DiscoveryGraphExplorerProps): React.ReactElement => {
  const { focus, goToFocus, focusUp, revealFromViewport } = useDiscoveryFocus(layout);

  const { kiNodes, isPending, notices: kiNotices } = useDiscoveryKiNodes(aiIndexId, layout, focus);

  const { selectedKi, selectKi, deselectKi } = useSelectedKiNode(kiNodes, isPending);

  const {
    edges,
    notices: edgeNotices,
    isLoading: isLoadingEdges,
  } = useDiscoveryKiEdges({
    aiIndexId,
    layout,
    kiNodes,
    focus,
    selectedKi,
  });

  const renderedNodes = useMemo(
    () => getRenderedNodes({ layout, kiNodes, focus, selectedKiId: selectedKi?.id, edges }),
    [kiNodes, layout, focus, selectedKi?.id, edges]
  );

  const navigate = useCallback(
    ({ focusId, kiNodeId }: DiscoveryEdge['destination']) => {
      if (focusId !== focus) {
        goToFocus(focusId);
      }
      if (kiNodeId !== undefined) {
        selectKi(kiNodeId);
      }
    },
    [focus, goToFocus, selectKi]
  );

  const handleEdgeNavigate = useCallback(
    ({ destination }: DiscoveryEdge) => navigate(destination),
    [navigate]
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
      <SidePanelLayout
        main={
          <DiscoveryGraphCanvas
            renderedNodes={renderedNodes}
            edges={edges}
            isLoading={isLoading || isPending || isLoadingEdges}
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
        }
        side={
          <DiscoveryDetailsPanel
            aiIndexId={aiIndexId}
            layout={layout}
            focus={focus}
            selectedKi={selectedKi}
            onFocusChange={goToFocus}
            onKiSelect={selectKi}
            onKiDeselect={deselectKi}
            onNavigate={navigate}
            isLoading={isLoading}
          />
        }
        sideLabel={detailsAriaLabel}
      />
    </DiscoveryHoverCardProvider>
  );
};
