/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { filter, firstValueFrom } from 'rxjs';
import { isEmpty } from 'lodash';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import { getContentKey, type AttachmentInput } from '@kbn/agent-builder-common/attachments';
import { getTextBasedLayerQueries } from '@kbn/lens-common';
import { LensConfigBuilder, type LensAttributes } from '@kbn/lens-embeddable-utils';
import { VISUALIZATION_ATTACHMENT_TYPE } from './constants';
import type { VisualizationAttachmentData } from './visualization_types';

const TITLE_MAX_LENGTH = 512;
const QUERY_MAX_LENGTH = 2048;
const ESQL_MAX_LENGTH = 4096;

export type VisualizationAttachmentInput = AttachmentInput<
  typeof VISUALIZATION_ATTACHMENT_TYPE,
  VisualizationAttachmentData
>;

export interface LensChartCopyOptions {
  attributes: LensAttributes;
  /** Overrides the chart's own title. */
  title?: string;
  /** What a chart without ES|QL is built on, e.g. its data views. */
  dataSourceDescription: string;
  timeRange?: { from: string; to: string };
  /** Settings of the dashboard panel kept outside the chart, e.g. `hide_title`. */
  panelSettings?: Record<string, unknown>;
}

/**
 * Builds a visualization attachment holding a copy of a Lens chart. An ES|QL chart keeps its
 * query, so the agent can edit it; a data view chart is a read-only copy.
 */
export const buildLensChartAttachment = ({
  attributes,
  title,
  dataSourceDescription,
  timeRange,
  panelSettings,
}: LensChartCopyOptions): VisualizationAttachmentInput => {
  const { title: configTitle, ...visualization } = new LensConfigBuilder().toAPIFormat(attributes);
  const esql = getTextBasedLayerQueries(attributes)[0]?.esql.slice(0, ESQL_MAX_LENGTH);
  return {
    type: VISUALIZATION_ATTACHMENT_TYPE,
    data: {
      renderer: 'lens',
      query: (esql ?? dataSourceDescription).slice(0, QUERY_MAX_LENGTH),
      visualization: {
        ...visualization,
        title: (title || configTitle || '').slice(0, TITLE_MAX_LENGTH),
      },
      chart_type: visualization.type,
      ...(!isEmpty(panelSettings) && { panel_settings: panelSettings }),
      ...(esql && { esql }),
      ...(timeRange && { time_range: { from: timeRange.from, to: timeRange.to } }),
    },
  };
};

/**
 * Adds an attachment to the chat. A closed chat is opened first with the page's own chat config,
 * e.g. the Discover session and tools. Adding the same content again within a round replaces its
 * pending pill, while adding it in a later round sends it as a new version.
 */
export const addAttachmentToChat = async (
  agentBuilder: Pick<AgentBuilderPluginStart, 'openChat' | 'addAttachment' | 'events'>,
  attachment: AttachmentInput
): Promise<void> => {
  const { activeConversation$ } = agentBuilder.events.ui;
  let activeConversation = await firstValueFrom(activeConversation$);
  if (!activeConversation) {
    agentBuilder.openChat();
    activeConversation = await firstValueFrom(activeConversation$.pipe(filter(Boolean)));
  }
  const { data } = attachment;
  const round = activeConversation.conversation?.rounds.length ?? 0;
  agentBuilder.addAttachment({
    ...attachment,
    id: attachment.id ?? getContentKey(attachment, attachment.type),
    data: data && typeof data === 'object' ? { ...data, request_id: `round-${round}` } : data,
  });
};
