/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback } from 'react';
import useAsync from 'react-use/lib/useAsync';
import { i18n } from '@kbn/i18n';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import {
  addAttachmentToChat,
  buildLensChartAttachment,
} from '@kbn/agent-builder-visualizations-common';
import type { UnifiedHistogramChartProps } from '@kbn/unified-histogram';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { useCurrentDataView } from '../../state_management/redux';

const ADD_TO_CHAT_LABEL = i18n.translate('discover.chart.addToChatButton', {
  defaultMessage: 'Add to chat',
});

/**
 * An "Add to chat" toolbar button attaching the chart as a visualization. An ES|QL chart keeps its
 * query, so the agent can edit it; a data view chart is a read-only copy.
 */
export const useAddChartToChatActions = (): UnifiedHistogramChartProps['getAdditionalActions'] => {
  const { agentBuilder, capabilities } = useDiscoverServices();
  const dataView = useCurrentDataView();
  const { value: canAddToChat = false } = useAsync(async () => {
    if (!agentBuilder || capabilities.agentBuilder?.show !== true) {
      return false;
    }
    const { hasRequiredLicense, hasLlmConnector } = await agentBuilder.getAgentBuilderAccess();
    return hasRequiredLicense && hasLlmConnector;
  }, [agentBuilder, capabilities]);

  return useCallback<NonNullable<UnifiedHistogramChartProps['getAdditionalActions']>>(
    ({ attributes, relativeTimeRange }) => {
      if (!agentBuilder || !canAddToChat) {
        return [];
      }
      const onClick = () =>
        addAttachmentToChat(
          agentBuilder,
          buildLensChartAttachment({
            attributes: attributes as LensAttributes,
            // the histogram title is a generated placeholder, so the copy is labelled by its data view
            title: dataView.getName(),
            dataSourceDescription: `Built on the data view ${dataView.id} (index pattern: ${dataView.getIndexPattern()})`,
            timeRange: relativeTimeRange,
          })
        );
      return [
        {
          label: ADD_TO_CHAT_LABEL,
          toolTipContent: ADD_TO_CHAT_LABEL,
          iconType: 'addToChat',
          'data-test-subj': 'discoverChartAddToChat',
          onClick,
        },
      ];
    },
    [agentBuilder, canAddToChat, dataView]
  );
};
