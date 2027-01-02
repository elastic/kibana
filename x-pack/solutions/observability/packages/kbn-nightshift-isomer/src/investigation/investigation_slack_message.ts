/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaIsomerRuntime } from '@kbn/isomer';
import type { JsonObject } from '@kbn/utility-types';
import type { InvestigationCompositionParams } from './investigation_composition';

export type SlackBlock = JsonObject & { type: string };

/** Renders the composition as Slack blocks and fallback text, throwing if Isomer rejects it. */
export const renderInvestigationSlackMessage = async ({
  runtime,
  ...params
}: InvestigationCompositionParams & {
  runtime: KibanaIsomerRuntime;
}): Promise<{ text: string; blocks: SlackBlock[] }> => {
  const { buildInvestigationComposition } = await import('./investigation_composition');
  const { text, blocks } = runtime.surfaces.slack.render(buildInvestigationComposition(params), {
    heading: false,
  });
  return {
    text,
    // `section` cannot set the container width or initial collapsed state.
    // https://docs.slack.dev/reference/block-kit/blocks/container-block
    blocks: (blocks as SlackBlock[]).map((block) =>
      block.type === 'container'
        ? {
            ...block,
            width: 'full',
            ...(block.is_collapsible ? { default_collapsed: true } : {}),
          }
        : block
    ),
  };
};
