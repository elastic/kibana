/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MARKDOWN_EMBEDDABLE_TYPE, markdownStateSchema } from '@kbn/dashboard-markdown-schemas';
import { z, lazySchema } from '@kbn/zod/v4';
import { defineConfigPanelKind } from '../panel_kind';

/**
 * Markdown panel logic.
 *
 * Markdown is authored by value: `type: 'markdown'` content whose `config` is
 * passed through to the embeddable unchanged.
 */

/** By-value markdown panel config: the embeddable's markdown state, with bounded `content`. */
const markdownPanelConfigSchema = markdownStateSchema.extend({
  content: markdownStateSchema.shape.content.max(50000),
});

/** The markdown member of the panel content union. */
const markdownPanelContentSchema = lazySchema(() =>
  z.object({
    type: z.literal('markdown'),
    config: markdownPanelConfigSchema.describe(
      'Markdown panel config (e.g. { content }). On an existing panel, replaces its config.'
    ),
  })
);

export const markdownPanelKind = defineConfigPanelKind({
  type: 'markdown',
  embeddableType: MARKDOWN_EMBEDDABLE_TYPE,
  label: 'markdown',
  selection: {
    priority: 3,
    whenToUse:
      'static text, links, notes, or images from a URL (`![alt](url)`), with no data. For images next to live data, put the images in a markdown panel and the data in its own panel.',
  },
  contentSchema: markdownPanelContentSchema,
});
