/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaIsomerRuntime } from '@kbn/isomer';
import type { JsonObject } from '@kbn/utility-types';
import { DEFAULT_SHOWN_CHARTS } from './constants';
import type { InvestigationCompositionParams } from './investigation_composition';

export type SlackBlock = JsonObject & { type: string };

// `section` cannot set the container width or initial collapsed state.
// https://docs.slack.dev/reference/block-kit/blocks/container-block
const withContainerOptions = (blocks: readonly object[]): SlackBlock[] =>
  (blocks as SlackBlock[]).map((block) =>
    block.type === 'container'
      ? {
          ...block,
          width: 'full',
          ...(block.is_collapsible ? { default_collapsed: true } : {}),
        }
      : block
  );

const countCharts = (blocks: readonly object[]): number =>
  (blocks as SlackBlock[]).filter(({ type }) => type === 'data_visualization' || type === 'table')
    .length;

/**
 * Renders the composition as Slack blocks and fallback text, throwing if Isomer rejects it.
 * `withoutNativeBlocks` holds the blocks to resend if Slack refuses a native block, such as a chart.
 */
export const renderInvestigationSlackMessage = async ({
  runtime,
  ...params
}: Omit<InvestigationCompositionParams, 'shownCharts'> & {
  runtime: KibanaIsomerRuntime;
}): Promise<{ text: string; blocks: SlackBlock[]; withoutNativeBlocks?: SlackBlock[] }> => {
  const { buildInvestigationComposition } = await import('./investigation_composition');
  const render = (shownCharts: readonly number[]) =>
    runtime.surfaces.slack.render(buildInvestigationComposition({ ...params, shownCharts }), {
      heading: false,
    });
  type Rendered = ReturnType<typeof render>;

  // Isomer lists a chart that fits no Slack table point by point, which can pass Slack's message
  // size, so only charts that become a chart or a table are shown.
  const renderFitting = (blocksOf: (message: Rendered) => readonly object[]): Rendered => {
    let shown: readonly number[] = [];
    let message = render(shown);
    for (const chart of DEFAULT_SHOWN_CHARTS) {
      const candidate = render([...shown, chart]);
      if (countCharts(blocksOf(candidate)) > countCharts(blocksOf(message))) {
        shown = [...shown, chart];
        message = candidate;
      }
    }
    return message;
  };
  const plainBlocksOf = ({ blocks, withoutNativeBlocks }: Rendered): readonly object[] =>
    withoutNativeBlocks?.blocks ?? blocks;

  const { text, blocks, withoutNativeBlocks } = renderFitting((message) => message.blocks);
  return {
    text,
    blocks: withContainerOptions(blocks),
    ...(withoutNativeBlocks && {
      withoutNativeBlocks: withContainerOptions(plainBlocksOf(renderFitting(plainBlocksOf))),
    }),
  };
};
