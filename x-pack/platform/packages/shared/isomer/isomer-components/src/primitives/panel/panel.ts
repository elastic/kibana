/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveNode } from '@elastic/isomer-sdk';
import { unresolvedBodyNodeSchema, z } from '@elastic/isomer-sdk';
import { md } from '@elastic/isomer-sdk/markdown';
import type { SlackBlock } from '@elastic/isomer-sdk/slack';
import { SLACK_LIMITS, clampSlackText } from '@elastic/isomer-sdk/slack';

import { componentIcon, definePrimitive, oneLine, plainText } from '../../lib';
import type { MarkdownNode } from '../markdown';
import { panelReactRenderer } from './panel_react';

const panelSchema = z.object({
  type: z.literal('panel'),
  title: plainText(150)
    .optional()
    .describe("The label inside the frame, in plain text, such as a chart's name."),
  body: z.array(unresolvedBodyNodeSchema).min(1).describe('The framed content, in order.'),
});

/** A bordered frame around content, with an optional title inside it. */
export interface PanelNode extends PrimitiveNode {
  type: 'panel';
  title?: string;
  body: readonly PrimitiveNode[];
}

/** The depth of a level 3 `header`, as a `section` title. */
const TITLE_DEPTH = 4;

const SLACK_TITLE_LEVEL = 3;

const slackTitle = (title: string | undefined): SlackBlock[] =>
  title
    ? [
        {
          type: 'header',
          text: {
            type: 'plain_text',
            text: clampSlackText(oneLine(title), SLACK_LIMITS.headerTextChars),
            emoji: true,
          },
          level: SLACK_TITLE_LEVEL,
        },
      ]
    : [];

const errors: MarkdownNode = {
  type: 'markdown',
  text: 'Checkout errors rose from **0.4%** to **8.3%** after each restart.',
};

const example: PanelNode = { type: 'panel', title: 'Checkout error rate', body: [errors] };

// A frame with a label inside its top edge.
const icon = componentIcon(
  ({ accent, muted }) =>
    `<rect x="2.75" y="2.75" width="10.5" height="10.5" rx="1.5" stroke="${muted}"/><path d="M5 5.75h3.5" stroke="${accent}"/><path d="M5 10.75l2-2 1.5 1 2.5-2.5" stroke="${muted}"/>`
);

export const panel = definePrimitive<PanelNode, typeof panelSchema>({
  type: 'panel',
  schema: panelSchema,
  schemaFor: (bodyNodeSchema) =>
    panelSchema.extend({
      body: z.array(bodyNodeSchema).min(1).describe('The framed content, in order.'),
    }),
  catalog: {
    type: 'panel',
    purpose: 'A bordered frame that sets content, such as a chart, apart from the prose around it.',
    useWhen: ['A chart or other self-contained item needs a frame, with its title inside it.'],
    avoidWhen: ['The content is a part of the message with a label. Use a `section`.'],
    example,
  },
  icon,
  examples: [example, { type: 'panel', body: [errors] }],
  children: ({ body }) => body.map((node, index) => ({ node, path: `body[${index}]` })),
  renderers: {
    react: panelReactRenderer,
    text: ({ title, body }, { scope }) =>
      [title && oneLine(title), ...body.map((child) => scope.renderText(child))]
        .filter(Boolean)
        .join('\n\n'),
    markdown: ({ title, body }, { scope }) => [
      ...(title ? [md.heading(TITLE_DEPTH, oneLine(title))] : []),
      ...body.map((child) => scope.renderMarkdownContent(child)),
    ],
    // Slack has no frame, so the title leads the content as a header.
    slack: ({ title, body }, { collector, scope }) => [
      ...slackTitle(title),
      ...body.flatMap((child) => scope.renderSlack(child, collector)),
    ],
  },
});
