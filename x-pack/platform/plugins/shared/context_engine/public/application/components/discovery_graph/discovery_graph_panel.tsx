/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiEmptyPrompt,
  EuiPanel,
  EuiSkeletonRectangle,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout, KbnInfoCallout } from '@kbn/ui-callout';
import { ReactFlowProvider } from '@xyflow/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { MAX_KI_PAGE_SIZE } from '../../../../common/constants';
import type { GetAiIndexResponse } from '../../../../common/http_api/ai_indices';
import { useKiTypeCounts } from '../../hooks/use_ki_type_counts';
import { useListKi } from '../../hooks/use_list_ki';
import { getErrorMessage } from '../../utils/get_error_message';
import { DiscoveryBreadcrumbs } from './discovery_breadcrumbs';
import { getFocusNode } from './compute_reveal';
import { readDiscoveryFocusFromSearch, writeDiscoveryFocusToSearch } from './discovery_focus_url';
import { DiscoveryGraphCanvas } from './discovery_graph_canvas';
import { DiscoveryKiCard } from './discovery_ki_card';
import type { DiscoveryFocus, DiscoveryLayout, DiscoveryReveal } from './discovery_types';
import { getRenderedNodes } from './get_node_visibility';
import { getKiCircleId, packKiLayout, packKiSlots, packTypeLayout } from './pack_discovery_layout';
import { useDiscoveryCamera } from './use_discovery_camera';

const canvasContainerCss = css({
  height: 'calc(100vh - 320px)',
  minHeight: 360,
  width: '100%',
});

const panelTitle = i18n.translate('xpack.contextEngine.discoveryGraph.panelTitle', {
  defaultMessage: 'Discovery graph',
});

const emptyTitle = i18n.translate('xpack.contextEngine.discoveryGraph.emptyTitle', {
  defaultMessage: 'No Knowledge document types yet',
});

const emptyBody = i18n.translate('xpack.contextEngine.discoveryGraph.emptyBody', {
  defaultMessage: 'Dreamed types appear here once Knowledge documents exist.',
});

const loadErrorTitle = i18n.translate('xpack.contextEngine.discoveryGraph.loadErrorTitle', {
  defaultMessage: 'Unable to load the discovery graph',
});

const truncatedNotice = i18n.translate('xpack.contextEngine.discoveryGraph.truncatedNotice', {
  defaultMessage: 'Only the most common types are shown. Some types are omitted.',
});

const kiListLoadErrorTitle = i18n.translate(
  'xpack.contextEngine.discoveryGraph.kiListLoadErrorTitle',
  {
    defaultMessage: 'Unable to load Knowledge documents for this type',
  }
);

export interface DiscoveryGraphPanelProps {
  aiIndex: GetAiIndexResponse;
}

interface KiSelection {
  kiId: string;
  source: 'click' | 'zoom';
}

interface DiscoveryGraphBodyProps {
  aiIndex: GetAiIndexResponse;
  layout: DiscoveryLayout;
  truncated: boolean;
  initialFocus: DiscoveryFocus;
}

const buildSlotNodes = (layout: DiscoveryLayout, focus: DiscoveryFocus) => {
  if (focus.level === 'type') {
    const typeNode = getFocusNode(layout, focus);
    if (typeNode === undefined || typeNode.kind !== 'type') {
      return [];
    }
    return packKiSlots(typeNode, typeNode.count);
  }
  if (focus.level === 'group') {
    const groupNode = layout.byId.get(`group:${focus.group}`);
    if (groupNode === undefined) {
      return [];
    }
    return groupNode.children.flatMap((typeNode) => {
      if (typeNode.kind !== 'type') {
        return [];
      }
      return packKiSlots(typeNode, typeNode.count);
    });
  }
  return [];
};

const DiscoveryGraphBody = ({
  aiIndex,
  layout,
  truncated,
  initialFocus,
}: DiscoveryGraphBodyProps): React.ReactElement => {
  const history = useHistory();
  const { search } = useLocation();
  const camera = useDiscoveryCamera(layout);

  const [reveal, setReveal] = useState<DiscoveryReveal>(() => ({
    focus: initialFocus,
    kiId: undefined,
  }));
  const [settled, setSettled] = useState<DiscoveryReveal>(() => ({
    focus: initialFocus,
    kiId: undefined,
  }));
  const [selection, setSelection] = useState<KiSelection | undefined>();
  const [dismissedKiId, setDismissedKiId] = useState<string | undefined>();

  const settledKiIdRef = useRef(settled.kiId);
  useEffect(() => {
    if (settled.kiId !== settledKiIdRef.current) {
      setDismissedKiId(undefined);
      settledKiIdRef.current = settled.kiId;
    }
  }, [settled.kiId]);

  useEffect(() => {
    if (settled.kiId !== undefined && settled.kiId !== dismissedKiId) {
      setSelection({ kiId: settled.kiId, source: 'zoom' });
    }
    if (settled.kiId === undefined && selection?.source === 'zoom') {
      setSelection(undefined);
    }
  }, [dismissedKiId, selection?.source, settled.kiId]);

  useEffect(() => {
    const nextSearch = writeDiscoveryFocusToSearch(search, settled.focus);
    if (nextSearch !== search) {
      history.replace({ search: nextSearch });
    }
  }, [history, search, settled.focus]);

  const {
    kis,
    total: kiListTotal,
    error: kiListError,
    isLoading: isKiListLoading,
    isPreviousData: isKiListPreviousData,
  } = useListKi({
    aiIndexId: aiIndex.id,
    type: settled.focus.level === 'type' ? settled.focus.type : undefined,
    size: MAX_KI_PAGE_SIZE,
    includeSummary: false,
    enabled: settled.focus.level === 'type',
  });

  const settledTypeNode = useMemo(() => {
    if (settled.focus.level !== 'type') {
      return undefined;
    }
    const node = getFocusNode(layout, settled.focus);
    if (node === undefined || node.kind !== 'type') {
      return undefined;
    }
    return node;
  }, [layout, settled.focus]);

  const isKiListPending =
    settled.focus.level === 'type' && (isKiListLoading || isKiListPreviousData);

  const kiNodes = useMemo(() => {
    if (settledTypeNode === undefined || isKiListPending) {
      return [];
    }
    return packKiLayout(settledTypeNode, kis);
  }, [isKiListPending, kis, settledTypeNode]);

  const slotNodes = useMemo(
    () => buildSlotNodes(layout, reveal.focus),
    [layout, reveal.focus]
  );

  const renderedNodes = useMemo(
    () => getRenderedNodes({ layout, focus: reveal.focus, slotNodes, kiNodes }),
    [kiNodes, layout, reveal.focus, slotNodes]
  );

  const typeLabel = useMemo(() => {
    if (reveal.focus.level !== 'type') {
      return undefined;
    }
    const node = getFocusNode(layout, reveal.focus);
    return node?.label ?? reveal.focus.type;
  }, [layout, reveal.focus]);

  const selectedKi = useMemo(() => {
    if (selection === undefined) {
      return undefined;
    }
    return kis.find((ki) => getKiCircleId(ki) === selection.kiId);
  }, [kis, selection]);

  const handleSelectKi = useCallback((kiId: string) => {
    setDismissedKiId(undefined);
    setSelection({ kiId, source: 'click' });
  }, []);

  const loadingNodeId =
    settledTypeNode !== undefined && isKiListPending ? settledTypeNode.id : undefined;

  return (
    <>
      {truncated ? (
        <>
          <KbnInfoCallout announceOnMount title={truncatedNotice} />
          <EuiSpacer size="m" />
        </>
      ) : null}
      <DiscoveryBreadcrumbs
        focus={reveal.focus}
        typeLabel={typeLabel}
        onFocusChange={camera.flyToFocus}
      />
      <EuiSpacer size="s" />
      {settled.focus.level === 'type' && kiListError ? (
        <>
          <KbnDangerCallout
            announceOnMount
            title={kiListLoadErrorTitle}
            data-test-subj="contextDiscoveryGraphKiListError"
          >
            {getErrorMessage(kiListError)}
          </KbnDangerCallout>
          <EuiSpacer size="s" />
        </>
      ) : null}
      {settled.focus.level === 'type' && kiListTotal > MAX_KI_PAGE_SIZE ? (
        <>
          <EuiText size="s" color="subdued" data-test-subj="contextDiscoveryGraphKiListCap">
            <FormattedMessage
              id="xpack.contextEngine.discoveryGraph.showingPartialList"
              defaultMessage="Showing {shown} of {total}"
              values={{ shown: MAX_KI_PAGE_SIZE, total: kiListTotal }}
            />
          </EuiText>
          <EuiSpacer size="s" />
        </>
      ) : null}
      <div css={canvasContainerCss}>
        <DiscoveryGraphCanvas
          layout={layout}
          reveal={reveal}
          renderedNodes={renderedNodes}
          kiNodes={kiNodes}
          initialFocus={initialFocus}
          loadingNodeId={loadingNodeId}
          onRevealChange={setReveal}
          onRevealSettled={setSettled}
          onSelectKi={handleSelectKi}
        />
      </div>
      {selectedKi ? (
        <DiscoveryKiCard
          ki={selectedKi}
          aiIndexId={aiIndex.id}
          onClose={() => {
            if (selection !== undefined) {
              setDismissedKiId(selection.kiId);
            }
            setSelection(undefined);
          }}
        />
      ) : null}
    </>
  );
};

export const DiscoveryGraphPanel = ({ aiIndex }: DiscoveryGraphPanelProps): React.ReactElement => {
  const { search } = useLocation();
  const initialFocusRef = useRef<DiscoveryFocus | null>(null);
  if (initialFocusRef.current === null) {
    initialFocusRef.current = readDiscoveryFocusFromSearch(search);
  }
  const initialFocus = initialFocusRef.current;

  const {
    data: typeCountsData,
    isLoading: isTypeCountsLoading,
    error: typeCountsError,
  } = useKiTypeCounts({
    aiIndexId: aiIndex.id,
    enabled: true,
  });

  const layout = useMemo(
    () => packTypeLayout(typeCountsData?.types ?? []),
    [typeCountsData?.types]
  );

  const hasTypes = (typeCountsData?.types.length ?? 0) > 0;

  const renderBody = (): React.ReactElement => {
    if (isTypeCountsLoading) {
      return (
        <EuiSkeletonRectangle
          width="100%"
          height={360}
          data-test-subj="contextDiscoveryGraphLoading"
        />
      );
    }

    if (typeCountsError) {
      return (
        <KbnDangerCallout
          announceOnMount
          title={loadErrorTitle}
          data-test-subj="contextDiscoveryGraphTypeCountsError"
        >
          {getErrorMessage(typeCountsError)}
        </KbnDangerCallout>
      );
    }

    if (!hasTypes) {
      return (
        <EuiEmptyPrompt
          iconType="graphApp"
          titleSize="s"
          title={<h3>{emptyTitle}</h3>}
          body={<p>{emptyBody}</p>}
          data-test-subj="contextDiscoveryGraphEmpty"
        />
      );
    }

    return (
      <ReactFlowProvider>
        <DiscoveryGraphBody
          aiIndex={aiIndex}
          layout={layout}
          truncated={typeCountsData?.truncated === true}
          initialFocus={initialFocus}
        />
      </ReactFlowProvider>
    );
  };

  return (
    <EuiPanel hasBorder paddingSize="l" data-test-subj="contextDiscoveryGraphPanel">
      <EuiTitle size="xs">
        <h2>{panelTitle}</h2>
      </EuiTitle>
      <EuiSpacer size="m" />
      {renderBody()}
    </EuiPanel>
  );
};