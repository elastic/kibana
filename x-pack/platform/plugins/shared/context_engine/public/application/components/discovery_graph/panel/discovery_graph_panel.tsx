/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSkeletonRectangle,
  EuiSpacer,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { ReactFlowProvider } from '@xyflow/react';
import React, { useMemo } from 'react';
import type { GetAiIndexResponse } from '../../../../../common/http_api/ai_indices';
import { useKiTypeCounts } from '../../../hooks/use_ki_type_counts';
import { getErrorMessage } from '../../../utils/get_error_message';
import type { KiViewMode } from '../../ki/ki_view_mode_toggle';
import { KiViewModeToggle } from '../../ki/ki_view_mode_toggle';
import { DISCOVERY_GRAPH_TYPE_PATTERNS } from '../constants';
import { DiscoveryGraphFrame } from '../graph/canvas/discovery_graph_frame';
import { packTypeLayout } from '../graph/layout/pack_layout';
import {
  DiscoveryGraphSettingsProvider,
  useDiscoveryGraphSettings,
} from '../settings/settings_context';
import { DiscoveryGraphBody } from './discovery_graph_body';
import type { DiscoveryGraphNotice } from './discovery_graph_notices';

export interface DiscoveryGraphPanelProps {
  aiIndex: GetAiIndexResponse;
  viewMode: KiViewMode;
  onViewModeChange: (viewMode: KiViewMode) => void;
}

const DiscoveryGraphLoading = (): React.ReactElement => (
  <DiscoveryGraphFrame>
    <EuiSkeletonRectangle
      width="100%"
      height="100%"
      borderRadius="none"
      data-test-subj="contextDiscoveryGraphLoading"
    />
  </DiscoveryGraphFrame>
);

interface DiscoveryGraphTypeCountsErrorProps {
  error: Error;
}

const DiscoveryGraphTypeCountsError = ({
  error,
}: DiscoveryGraphTypeCountsErrorProps): React.ReactElement => (
  <KbnDangerCallout
    announceOnMount
    title={
      <FormattedMessage
        id="xpack.contextEngine.discoveryGraph.loadErrorTitle"
        defaultMessage="Unable to load the discovery graph"
      />
    }
    data-test-subj="contextDiscoveryGraphTypeCountsError"
  >
    {getErrorMessage(error)}
  </KbnDangerCallout>
);

const DiscoveryGraphEmpty = (): React.ReactElement => (
  <DiscoveryGraphFrame>
    <EuiFlexGroup alignItems="center" justifyContent="center" css={{ height: '100%' }}>
      <EuiEmptyPrompt
        iconType="graphApp"
        titleSize="s"
        title={
          <h3>
            <FormattedMessage
              id="xpack.contextEngine.discoveryGraph.emptyTitle"
              defaultMessage="No facts or entities yet"
            />
          </h3>
        }
        body={
          <p>
            <FormattedMessage
              id="xpack.contextEngine.discoveryGraph.emptyBody"
              defaultMessage="Fact and entity types appear here once dreaming creates Knowledge documents."
            />
          </p>
        }
        data-test-subj="contextDiscoveryGraphEmpty"
      />
    </EuiFlexGroup>
  </DiscoveryGraphFrame>
);

const DiscoveryGraphPanelContent = ({
  aiIndex,
  viewMode,
  onViewModeChange,
}: DiscoveryGraphPanelProps): React.ReactElement => {
  const { settings } = useDiscoveryGraphSettings();
  const {
    data: typeCountsData,
    isLoading: isTypeCountsLoading,
    error: typeCountsError,
  } = useKiTypeCounts({
    aiIndexId: aiIndex.id,
    types: DISCOVERY_GRAPH_TYPE_PATTERNS,
  });

  const layout = useMemo(
    () =>
      packTypeLayout(typeCountsData?.types ?? [], {
        layout: settings.layout,
        geometry: settings.geometry,
      }),
    [typeCountsData?.types, settings.layout, settings.geometry]
  );

  const hasTypes = (typeCountsData?.types.length ?? 0) > 0;

  const graphBodyNotices = useMemo((): readonly DiscoveryGraphNotice[] => {
    if (typeCountsData?.truncated !== true) {
      return [];
    }

    return [
      {
        id: 'typesTruncated',
        severity: 'warning',
        'data-test-subj': 'contextDiscoveryGraphTypeCountsTruncated',
        title: i18n.translate('xpack.contextEngine.discoveryGraph.typesTruncatedTitle', {
          defaultMessage: 'Displaying only the {shown, number} largest Knowledge document types',
          values: { shown: typeCountsData.types.length },
        }),
      },
    ];
  }, [typeCountsData?.truncated, typeCountsData?.types.length]);

  const renderContent = (): React.ReactElement => {
    if (isTypeCountsLoading) {
      return <DiscoveryGraphLoading />;
    }

    if (typeCountsError) {
      return <DiscoveryGraphTypeCountsError error={typeCountsError} />;
    }

    if (!hasTypes) {
      return <DiscoveryGraphEmpty />;
    }

    return (
      <ReactFlowProvider>
        <DiscoveryGraphBody aiIndexId={aiIndex.id} layout={layout} notices={graphBodyNotices} />
      </ReactFlowProvider>
    );
  };

  return (
    <div data-test-subj="contextDiscoveryGraphPanel">
      <EuiFlexGroup justifyContent="flexEnd" responsive={false}>
        <EuiFlexItem grow={false}>
          <KiViewModeToggle viewMode={viewMode} onViewModeChange={onViewModeChange} />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {renderContent()}
    </div>
  );
};

export const DiscoveryGraphPanel = (props: DiscoveryGraphPanelProps): React.ReactElement => (
  <DiscoveryGraphSettingsProvider>
    <DiscoveryGraphPanelContent {...props} />
  </DiscoveryGraphSettingsProvider>
);
