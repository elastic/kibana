/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPanel, useEuiTheme } from '@elastic/eui';
import React, { useState } from 'react';
import type { GetAiIndexResponse } from '../../../../common/http_api/ai_indices';
import { DiscoveryGraphPanelLazy } from '../discovery_graph/panel/discovery_graph_panel_lazy';
import type { KiViewMode } from './ki_view_mode_toggle';
import { ListKiView } from './list/list_ki_view';

interface KnowledgeDocumentsPanelProps {
  aiIndex: GetAiIndexResponse;
  discoverHref?: string;
}

/** The Knowledge documents tab: owns the view mode and shows either the list or the graph. */
export const KnowledgeDocumentsPanel = ({
  aiIndex,
  discoverHref,
}: KnowledgeDocumentsPanelProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const [viewMode, setViewMode] = useState<KiViewMode>('list');

  return (
    <EuiPanel
      hasBorder
      paddingSize="l"
      css={{ borderRadius: euiTheme.border.radius.panel }}
      data-test-subj="contextListKiPanel"
    >
      {viewMode === 'graph' ? (
        <DiscoveryGraphPanelLazy
          aiIndex={aiIndex}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
        />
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
