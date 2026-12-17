/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveNode } from '@elastic/isomer-sdk';
import { unresolvedBodyNodeSchema, z } from '@elastic/isomer-sdk';
import { md } from '@elastic/isomer-sdk/markdown';
import { SLACK_LIMITS, clampSlackText, slackContainer } from '@elastic/isomer-sdk/slack';

import {
  componentIcon,
  definePrimitive,
  oneLine,
  plainText,
  slackBadgeText,
  tagSchema,
  type Tag,
} from '../../lib';
import type { MarkdownNode } from '../markdown';
import type { TableNode } from '../table';
import { disclosureReactRenderer } from './disclosure_react';

const disclosureSchema = z.object({
  type: z.literal('disclosure'),
  title: plainText(150).describe('The label the reader clicks to expand it, in plain text.'),
  subtitle: plainText(150)
    .optional()
    .describe('A line under the title saying what it holds, in plain text.'),
  tag: tagSchema
    .optional()
    .describe(
      'A badge after the title, such as how many items it holds. Text shows it in parentheses.'
    ),
  open: z.boolean().optional().describe('Starts expanded. It starts collapsed by default.'),
  flush: z
    .boolean()
    .optional()
    .describe(
      'Draws the content edge to edge under a rule, with the chevron before the title, for rows with their own padding.'
    ),
  body: z.array(unresolvedBodyNodeSchema).min(1).describe('The hidden content, in order.'),
});

/** A labeled panel the reader expands to see its content. */
export interface DisclosureNode extends PrimitiveNode {
  type: 'disclosure';
  title: string;
  subtitle?: string;
  tag?: Tag;
  open?: boolean;
  flush?: boolean;
  body: readonly PrimitiveNode[];
}

/** The depth of a level 3 `header`, as a `section` title. */
const TITLE_DEPTH = 4;

const titleText = ({ title, tag }: DisclosureNode): string =>
  tag ? `${oneLine(title)} (${oneLine(tag.text)})` : oneLine(title);

const evidence: MarkdownNode = {
  type: 'markdown',
  text: '- Every slow request passes through the new auth middleware.\n- The middleware queries Postgres synchronously.',
};

const alerts: TableNode = {
  type: 'table',
  columns: [{ label: 'Alert' }, { label: 'What happened' }],
  rows: [['Checkout latency doubled', 'p99 rose from 300 ms to 2 s.']],
};

const example: DisclosureNode = {
  type: 'disclosure',
  title: 'Investigation details',
  subtitle: 'Evidence and how the conclusion was reached',
  body: [evidence],
};

// A frame with a label and a chevron.
const icon = componentIcon(
  ({ accent, muted }) =>
    `<rect x="2.75" y="4.75" width="10.5" height="6.5" rx="1.5" stroke="${muted}"/><path d="M5 8h3.5" stroke="${accent}"/><path d="M10 6.75l1.25 1.25L10 9.25" stroke="${muted}"/>`
);

export const disclosure = definePrimitive<DisclosureNode, typeof disclosureSchema>({
  type: 'disclosure',
  schema: disclosureSchema,
  schemaFor: (bodyNodeSchema) =>
    disclosureSchema.extend({
      body: z.array(bodyNodeSchema).min(1).describe('The hidden content, in order.'),
    }),
  catalog: {
    type: 'disclosure',
    purpose: 'A labeled panel the reader expands and collapses, collapsed at first unless `open`.',
    useWhen: [
      'Supporting detail most readers can skip, such as evidence behind a conclusion.',
      'Groups of a long list the reader may want to fold away, each with its count, set `open`.',
    ],
    avoidWhen: ['The reader has no reason to fold the content away. Use a `section`.'],
    example,
  },
  icon,
  examples: [
    example,
    { type: 'disclosure', title: 'Evidence', body: [evidence] },
    {
      type: 'disclosure',
      title: 'Critical',
      tag: { text: '1', badge: 'danger' },
      open: true,
      flush: true,
      body: [alerts],
    },
  ],
  children: ({ body }) => body.map((node, index) => ({ node, path: `body[${index}]` })),
  renderers: {
    react: disclosureReactRenderer,
    text: (node, { scope }) => {
      const { subtitle, body } = node;
      return [
        titleText(node),
        subtitle && oneLine(subtitle),
        ...body.map((child) => scope.renderText(child)),
      ]
        .filter(Boolean)
        .join('\n\n');
    },
    markdown: (node, { scope }) => [
      md.heading(TITLE_DEPTH, titleText(node)),
      ...(node.subtitle ? [md.paragraph(md.emphasis(oneLine(node.subtitle)))] : []),
      ...node.body.map((child) => scope.renderMarkdownContent(child)),
    ],
    slack: (node, { collector, scope }) => {
      const { subtitle, tag, open, body } = node;
      return slackContainer(
        clampSlackText(
          slackBadgeText(titleText(node), tag?.badge),
          SLACK_LIMITS.containerTitleChars
        ),
        body.flatMap((child) => scope.renderSlack(child, collector)),
        {
          ...(subtitle ? { subtitle: { type: 'plain_text', text: oneLine(subtitle) } } : {}),
          is_collapsible: true,
          ...(open !== undefined ? { default_collapsed: !open } : {}),
          fallbackLevel: 3,
        }
      );
    },
  },
});
