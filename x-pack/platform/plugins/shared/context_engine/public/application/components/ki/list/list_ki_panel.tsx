/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLoadingSpinner, EuiPanel } from '@elastic/eui';
import React, { Suspense, useState } from 'react';
import type { GetAiIndexResponse } from '../../../../../common/http_api/ai_indices';
import type { ListKiViewMode } from './list_ki_header';
import { ListKiHeader } from './list_ki_header';
import { ListKiView } from './list_ki_view';
import { useListKiPanelStyles } from './list_ki_panel_styles';

const DiscoveryGraphPanelLazy = React.lazy(() =>
  import('../../discovery_graph/panel/discovery_graph_panel').then(({ DiscoveryGraphPanel }) => ({
    default: DiscoveryGraphPanel,
  }))
);

interface ListKiPanelProps {
  aiIndex: GetAiIndexResponse;
  discoverHref?: string;
}

/**
 * The Knowledge documents tab: header, then either the graph or the type tiles, filters row, and
 * the list next to the viewer.
 */
export const ListKiPanel = ({ aiIndex, discoverHref }: ListKiPanelProps) => {
  const [viewMode, setViewMode] = useState<ListKiViewMode>('list');
  const styles = useListKiPanelStyles();

  return (
    <EuiPanel hasBorder paddingSize="l" css={styles.panel} data-test-subj="contextListKiPanel">
      {viewMode === 'graph' ? (
        <>
          <ListKiHeader
            discoverHref={discoverHref}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
          />
          <Suspense
            fallback={
              <EuiLoadingSpinner size="m" data-test-subj="contextDiscoveryGraphPanelLoading" />
            }
          >
            <DiscoveryGraphPanelLazy aiIndex={aiIndex} />
          </Suspense>
        </>
      ) : (
        <ListKiView
          aiIndex={aiIndex}
          discoverHref={discoverHref}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
        />
      )}
    </EuiPanel>
  );
};
