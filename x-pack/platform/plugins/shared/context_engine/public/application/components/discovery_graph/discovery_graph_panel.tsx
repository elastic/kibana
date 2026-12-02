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
import React, { useCallback, useMemo, useState } from 'react';
import { MAX_KI_PAGE_SIZE } from '../../../../common/constants';
import type { GetAiIndexResponse } from '../../../../common/http_api/ai_indices';
import { useKiTypeCounts } from '../../hooks/use_ki_type_counts';
import { useListKi } from '../../hooks/use_list_ki';
import { getErrorMessage } from '../../utils/get_error_message';
import { DiscoveryBreadcrumbs } from './discovery_breadcrumbs';
import { getFocusNode } from './compute_focus';
import { DiscoveryGraphCanvas } from './discovery_graph_canvas';
import { DiscoveryKiCard } from './discovery_ki_card';
import type { DiscoveryFocus, DiscoveryLayout } from './discovery_types';
import { getRenderedNodes } from './get_node_visibility';
import { getKiCircleId, packKiLayout, packTypeLayout } from './pack_discovery_layout';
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

interface DiscoveryGraphBodyProps {
  aiIndex: GetAiIndexResponse;
  layout: DiscoveryLayout;
  truncated: boolean;
}

const ROOT_FOCUS: DiscoveryFocus = { level: 'root' };

const DiscoveryGraphBody = ({
  aiIndex,
  layout,
  truncated,
}: DiscoveryGraphBodyProps): React.ReactElement => {
  const camera = useDiscoveryCamera(layout);
  const [focus, setFocus] = useState<DiscoveryFocus>(ROOT_FOCUS);
  const [selectedKiId, setSelectedKiId] = useState<string | undefined>();

  const {
    kis,
    total: kiListTotal,
    error: kiListError,
    isLoading: isKiListLoading,
    isPreviousData: isKiListPreviousData,
  } = useListKi({
    aiIndexId: aiIndex.id,
    type: focus.level === 'type' ? focus.type : undefined,
    size: MAX_KI_PAGE_SIZE,
    enabled: focus.level === 'type',
  });

  const focusTypeNode = useMemo(() => {
    if (focus.level !== 'type') {
      return undefined;
    }
    const node = getFocusNode(layout, focus);
    if (node === undefined || node.kind !== 'type') {
      return undefined;
    }
    return node;
  }, [layout, focus]);

  const isKiListPending =
    focus.level === 'type' && (isKiListLoading || isKiListPreviousData);

  const kiNodes = useMemo(() => {
    if (focusTypeNode === undefined || isKiListPending) {
      return [];
    }
    return packKiLayout(focusTypeNode, kis);
  }, [focusTypeNode, isKiListPending, kis]);

  const renderedNodes = useMemo(
    () => getRenderedNodes({ layout, focus, kiNodes }),
    [kiNodes, layout, focus]
  );

  const typeLabel = useMemo(() => {
    if (focus.level !== 'type') {
      return undefined;
    }
    const node = getFocusNode(layout, focus);
    return node?.label ?? focus.type;
  }, [layout, focus]);

  const selectedKi = useMemo(() => {
    if (selectedKiId === undefined) {
      return undefined;
    }
    return kis.find((ki) => getKiCircleId(ki) === selectedKiId);
  }, [kis, selectedKiId]);

  const handleSelectKi = useCallback((kiId: string) => {
    setSelectedKiId(kiId);
  }, []);

  const loadingNodeId =
    focusTypeNode !== undefined && isKiListPending ? focusTypeNode.id : undefined;

  return (
    <>
      {truncated ? (
        <>
          <KbnInfoCallout announceOnMount title={truncatedNotice} />
          <EuiSpacer size="m" />
        </>
      ) : null}
      <DiscoveryBreadcrumbs
        focus={focus}
        typeLabel={typeLabel}
        onFocusChange={camera.flyToFocus}
      />
      <EuiSpacer size="s" />
      {focus.level === 'type' && kiListError ? (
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
      {focus.level === 'type' && kiListTotal > MAX_KI_PAGE_SIZE ? (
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
          focus={focus}
          renderedNodes={renderedNodes}
          initialFocus={ROOT_FOCUS}
          loadingNodeId={loadingNodeId}
          onFocusChange={setFocus}
          onSelectKi={handleSelectKi}
        />
      </div>
      {selectedKi ? (
        <DiscoveryKiCard
          ki={selectedKi}
          aiIndexId={aiIndex.id}
          onClose={() => {
            setSelectedKiId(undefined);
          }}
        />
      ) : null}
    </>
  );
};

export const DiscoveryGraphPanel = ({ aiIndex }: DiscoveryGraphPanelProps): React.ReactElement => {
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