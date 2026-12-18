/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLoadingSpinner } from '@elastic/eui';
import React, { Suspense } from 'react';
import type { DiscoveryGraphPanelProps } from './discovery_graph_panel';

// The graph pulls in React Flow, so it loads only when the Graph view is opened.
const DiscoveryGraphPanel = React.lazy(() =>
  import('./discovery_graph_panel').then(({ DiscoveryGraphPanel: Panel }) => ({ default: Panel }))
);

export const DiscoveryGraphPanelLazy = (props: DiscoveryGraphPanelProps): React.ReactElement => (
  <Suspense
    fallback={<EuiLoadingSpinner size="m" data-test-subj="contextDiscoveryGraphPanelLoading" />}
  >
    <DiscoveryGraphPanel {...props} />
  </Suspense>
);
