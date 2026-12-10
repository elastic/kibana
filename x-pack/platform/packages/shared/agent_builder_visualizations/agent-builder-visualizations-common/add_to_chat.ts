/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { filter, firstValueFrom } from 'rxjs';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { AttachmentInput } from '@kbn/agent-builder-common/attachments';
import {
  isLensESQLConfig,
  LensConfigBuilder,
  type LensApiConfig,
  type LensAttributes,
} from '@kbn/lens-embeddable-utils';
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
}

/** The ES|QL query of a chart, or of the first ES|QL layer of an XY chart. */
const getLensESQLQuery = (config: LensApiConfig): string | undefined => {
  if (!isLensESQLConfig(config)) return;
  if (config.type !== 'xy') return config.data_source.query;
  const layer = config.layers.find(
    (item) => 'data_source' in item && item.data_source?.type === 'esql'
  );
  return layer && 'data_source' in layer && layer.data_source?.type === 'esql'
    ? layer.data_source.query
    : undefined;
};

/**
 * Builds a visualization attachment holding a copy of a Lens chart. An ES|QL chart keeps its
 * query, so the agent can edit it; a data view chart is a read-only copy.
 */
export const buildLensChartAttachment = ({
  attributes,
  title,
  dataSourceDescription,
  timeRange,
}: LensChartCopyOptions): VisualizationAttachmentInput => {
  const { title: configTitle, ...visualization } = new LensConfigBuilder().toAPIFormat(attributes);
  const esql = getLensESQLQuery(visualization)?.slice(0, ESQL_MAX_LENGTH);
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
      ...(esql && { esql }),
      ...(timeRange && { time_range: { from: timeRange.from, to: timeRange.to } }),
    },
  };
};

/**
 * Adds an attachment to the chat. A closed chat is opened first with the page's own chat config,
 * e.g. the Discover session and tools.
 */
export const addAttachmentToChat = async (
  agentBuilder: Pick<AgentBuilderPluginStart, 'openChat' | 'addAttachment' | 'events'>,
  attachment: AttachmentInput
): Promise<void> => {
  const { activeConversation$ } = agentBuilder.events.ui;
  if (!(await firstValueFrom(activeConversation$))) {
    agentBuilder.openChat();
    await firstValueFrom(activeConversation$.pipe(filter(Boolean)));
  }
  agentBuilder.addAttachment(attachment);
};
