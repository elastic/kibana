/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PrimitiveCatalogEntry, PrimitiveNode } from '@elastic/isomer-sdk';
import { navigationHref, sanitizeNavigationHref, z } from '@elastic/isomer-sdk';
import { fromTextChildren } from '@elastic/isomer-sdk/author';
import { md } from '@elastic/isomer-sdk/markdown';
import { SLACK_LIMITS, clampSlackText } from '@elastic/isomer-sdk/slack';

import {
  componentIcon,
  definePrimitive,
  DOT_COLORS,
  ICON_NAMES,
  lineClamp,
  oneLine,
  plainText,
  slackIconText,
} from '../../lib';
import { headerReactRenderer } from './header_react';

const schema = z.object({
  type: z.literal('header'),
  text: fromTextChildren(plainText(200).describe('The heading, in plain text.')),
  level: z
    .literal([1, 2, 3, 4])
    .optional()
    .describe('1 to 4, largest to smallest. Omit it for a title; use 3 to label a section.'),
  lines: lineClamp(),
  lead: plainText(100)
    .optional()
    .describe('Muted text before the heading, on the same line, such as a greeting.'),
  icon: z
    .object({
      name: z.enum(ICON_NAMES).describe('The EUI icon.'),
      dot: z.enum(DOT_COLORS).optional().describe('A dot of this color on the icon, for a status.'),
    })
    .strict()
    .optional()
    .describe(
      'An icon in a circle beside the heading. Slack shows the closest emoji; text and Markdown leave it out.'
    ),
  url: navigationHref({ max: SLACK_LIMITS.urlChars })
    .optional()
    .describe(
      'The URL the heading links to. Slack cannot link a header, so there it shows the text alone.'
    ),
});

/** A heading: a message's title, or a section's label. */
export type HeaderNode = z.infer<typeof schema> & PrimitiveNode;

/** A composition's own title is depth 1, so a level 1 header sits one below it. */
export const HEADING_DEPTH = { 1: 2, 2: 3, 3: 4, 4: 5 } as const;

const leadText = ({ lead }: HeaderNode): string => (lead ? `${oneLine(lead)} ` : '');

const example: HeaderNode = { type: 'header', text: 'Impact', level: 3 };

// An H over an underline.
const icon = componentIcon(
  ({ accent, fg }) =>
    `<path d="M4.5 3.5v7M11.5 3.5v7M4.5 7h7" stroke="${fg}"/><path d="M4 13h8" stroke="${accent}"/>`
);

const catalog: PrimitiveCatalogEntry = {
  type: 'header',
  purpose: 'A heading for a message, or a label that stands on its own.',
  useWhen: ['The message needs a title.', 'A label stands on its own, with no content to group.'],
  avoidWhen: [
    'The heading is part of Markdown prose. Use a Markdown heading in `markdown`.',
    'The label groups the content under it. Use a `section`.',
  ],
  example,
};

export const header = definePrimitive<HeaderNode, typeof schema>({
  type: 'header',
  schema,
  catalog,
  icon,
  examples: [
    { type: 'header', text: 'Checkout latency doubled on web-prod' },
    {
      type: 'header',
      text: 'Checkout latency doubled on web-prod',
      url: 'https://kibana.example.com/app/investigations/1',
    },
    example,
    {
      type: 'header',
      icon: { name: 'warning', dot: 'danger' },
      lead: 'Good evening!',
      text: '8 alerts need you',
    },
    ...([1, 2, 4] as const).map((level): HeaderNode => ({
      type: 'header',
      text: `A level ${level} header`,
      level,
    })),
  ],
  renderers: {
    react: headerReactRenderer,
    text: (node) => `${leadText(node)}${oneLine(node.text)}`,
    markdown: (node) => {
      const { text, level = 1, url } = node;
      const href = url && sanitizeNavigationHref(url);
      return md.heading(
        HEADING_DEPTH[level],
        leadText(node),
        href ? md.link(oneLine(text), href) : oneLine(text)
      );
    },
    slack: (node) => ({
      type: 'header',
      text: {
        type: 'plain_text',
        text: clampSlackText(
          slackIconText(`${leadText(node)}${oneLine(node.text)}`, node.icon?.name),
          SLACK_LIMITS.headerTextChars
        ),
        emoji: true,
      },
      ...(node.level ? { level: node.level } : {}),
    }),
  },
});
