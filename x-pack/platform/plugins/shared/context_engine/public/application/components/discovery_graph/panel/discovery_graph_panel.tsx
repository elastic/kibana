/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiEmptyPrompt, EuiSkeletonRectangle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { ReactFlowProvider } from '@xyflow/react';
import React, { useMemo } from 'react';
import type { GetAiIndexResponse } from '../../../../../common/http_api/ai_indices';
import { useKiTypeCounts } from '../../../hooks/use_ki_type_counts';
import { getErrorMessage } from '../../../utils/get_error_message';
import { DISCOVERY_GRAPH_TYPE_PATTERNS } from '../constants';
import { packTypeLayout } from '../graph/layout/pack_layout';
import { DiscoveryGraphBody } from './discovery_graph_body';

const emptyTitle = i18n.translate('xpack.contextEngine.discoveryGraph.emptyTitle', {
  defaultMessage: 'No Knowledge document types yet',
});

const emptyBody = i18n.translate('xpack.contextEngine.discoveryGraph.emptyBody', {
  defaultMessage: 'Dreamed types appear here once Knowledge documents exist.',
});

const loadErrorTitle = i18n.translate('xpack.contextEngine.discoveryGraph.loadErrorTitle', {
  defaultMessage: 'Unable to load the discovery graph',
});

export interface DiscoveryGraphPanelProps {
  aiIndex: GetAiIndexResponse;
}

const DiscoveryGraphLoading = (): React.ReactElement => (
  <EuiSkeletonRectangle width="100%" height={360} data-test-subj="contextDiscoveryGraphLoading" />
);

interface DiscoveryGraphTypeCountsErrorProps {
  error: Error;
}

const DiscoveryGraphTypeCountsError = ({
  error,
}: DiscoveryGraphTypeCountsErrorProps): React.ReactElement => (
  <KbnDangerCallout
    announceOnMount
    title={loadErrorTitle}
    data-test-subj="contextDiscoveryGraphTypeCountsError"
  >
    {getErrorMessage(error)}
  </KbnDangerCallout>
);

const DiscoveryGraphEmpty = (): React.ReactElement => (
  <EuiEmptyPrompt
    iconType="graphApp"
    titleSize="s"
    title={<h3>{emptyTitle}</h3>}
    body={<p>{emptyBody}</p>}
    data-test-subj="contextDiscoveryGraphEmpty"
  />
);

export const DiscoveryGraphPanel = ({ aiIndex }: DiscoveryGraphPanelProps): React.ReactElement => {
  const {
    data: typeCountsData,
    isLoading: isTypeCountsLoading,
    error: typeCountsError,
  } = useKiTypeCounts({
    aiIndexId: aiIndex.id,
    types: DISCOVERY_GRAPH_TYPE_PATTERNS,
  });

  const layout = useMemo(
    () => packTypeLayout(typeCountsData?.types ?? []),
    [typeCountsData?.types]
  );

  const hasTypes = (typeCountsData?.types.length ?? 0) > 0;

  if (isTypeCountsLoading) {
    return (
      <div data-test-subj="contextDiscoveryGraphPanel">
        <DiscoveryGraphLoading />
      </div>
    );
  }

  if (typeCountsError) {
    return (
      <div data-test-subj="contextDiscoveryGraphPanel">
        <DiscoveryGraphTypeCountsError error={typeCountsError} />
      </div>
    );
  }

  if (!hasTypes) {
    return (
      <div data-test-subj="contextDiscoveryGraphPanel">
        <DiscoveryGraphEmpty />
      </div>
    );
  }

  return (
    <div data-test-subj="contextDiscoveryGraphPanel">
      <ReactFlowProvider>
        <DiscoveryGraphBody
          aiIndexId={aiIndex.id}
          layout={layout}
          truncated={typeCountsData?.truncated === true}
        />
      </ReactFlowProvider>
    </div>
  );
};
