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
import { filter, firstValueFrom } from 'rxjs';
import { i18n } from '@kbn/i18n';
import { getLensESQLQuery, LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import type { UnifiedHistogramChartProps } from '@kbn/unified-histogram';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { useCurrentDataView } from '../../state_management/redux';

// the agent builder visualization attachment, which renders a Lens API config inline in the chat
const VISUALIZATION_ATTACHMENT_TYPE = 'visualization';
const QUERY_MAX_LENGTH = 2048;
const ESQL_MAX_LENGTH = 4096;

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
      const onClick = async () => {
        // the histogram title is a generated placeholder, so the copy is labelled by its data view
        const { title, ...visualization } = new LensConfigBuilder().toAPIFormat(
          attributes as LensAttributes
        );
        const esql = getLensESQLQuery(visualization)?.slice(0, ESQL_MAX_LENGTH);
        const attachment = {
          type: VISUALIZATION_ATTACHMENT_TYPE,
          data: {
            renderer: 'lens',
            query: (
              esql ??
              `Built on the data view ${dataView.id} (index pattern: ${dataView.getIndexPattern()})`
            ).slice(0, QUERY_MAX_LENGTH),
            visualization: { ...visualization, title: dataView.getName() },
            chart_type: visualization.type,
            ...(esql && { esql }),
            time_range: { from: relativeTimeRange.from, to: relativeTimeRange.to },
          },
        };
        const { activeConversation$ } = agentBuilder.events.ui;
        if (!(await firstValueFrom(activeConversation$))) {
          // opens with the Discover session and tools
          agentBuilder.openChat();
          await firstValueFrom(activeConversation$.pipe(filter(Boolean)));
        }
        agentBuilder.addAttachment(attachment);
      };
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
