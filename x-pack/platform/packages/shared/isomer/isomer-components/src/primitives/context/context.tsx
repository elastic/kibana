/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment } from 'react';
import type { PrimitiveNode } from '@elastic/isomer-sdk';
import { nodeAnchor, z } from '@elastic/isomer-sdk';
import { fromChildren } from '@elastic/isomer-sdk/author';
import { md } from '@elastic/isomer-sdk/markdown';
import { SLACK_LIMITS } from '@elastic/isomer-sdk/slack';
import { classNames, isomerDistillery } from '@kbn/isomer-theme';
import {
  BADGE_COLORS,
  badgeHandles,
  componentIcon,
  definePrimitive,
  ICON_NAMES,
  IconGlyph,
  plainText,
} from '../../lib';
import { itemText, joinedItems, relativeTime } from './context_items';
import { contextSlackRenderer } from './context_slack';

const itemSchema = z
  .object({
    text: plainText(500).describe('One short fact, in plain text.'),
    badge: z
      .enum(BADGE_COLORS)
      .optional()
      .describe(
        'Draws the fact as a badge of this color, such as a severity or an affected entity. Slack puts a circle of the color before its text; text and Markdown show its text alone.'
      ),
    icon: z
      .enum(ICON_NAMES)
      .optional()
      .describe(
        'An EUI icon drawn before the text, such as what kind of event the fact names. Slack shows the closest emoji; text and Markdown leave it out.'
      ),
    time: z.iso
      .datetime({ offset: true })
      .optional()
      .describe(
        'An instant written after the text, such as `Updated` and when: relative where drawn and on Slack, absolute UTC in text and Markdown.'
      ),
  })
  .strict();

const contextSchema = z.object({
  type: z.literal('context'),
  items: fromChildren(
    'item',
    z
      .array(itemSchema)
      .min(1)
      .max(SLACK_LIMITS.contextElements)
      .describe('Facts shown on one line, in order. 1 to 10.'),
    { text: 'text' }
  ),
});

/** A line of small, secondary facts, such as a status, an owner, or a time. */
export type ContextNode = z.infer<typeof contextSchema> & PrimitiveNode;

const SEPARATOR = ' · ';

const example: ContextNode = {
  type: 'context',
  items: [{ text: '⚠️ Investigation failed' }, { text: 'Automation: Checkout errors' }],
};

const badgeExample: ContextNode = {
  type: 'context',
  items: [
    { text: 'Updated', time: '2026-11-03T14:00:00Z' },
    { text: 'Critical', badge: 'danger' },
    { text: 'checkout', badge: 'hollow' },
  ],
};

const iconExample: ContextNode = {
  type: 'context',
  items: [{ text: 'Trigger · Alert: Checkout error rate above 5%', icon: 'warning' }],
};

// Short facts on one line, split by dots.
const icon = componentIcon(
  ({ accent, muted }) =>
    `<path d="M2.5 8h2M7.25 8h1.5M11.5 8h2" stroke="${muted}"/><circle cx="6" cy="8" r="1.25" fill="${accent}"/><circle cx="10" cy="8" r="1.25" fill="${accent}"/>`
);

const { handles } = isomerDistillery.createStyleModule(
  'componentsContext',
  ({ css, tokens: { border, color, font, size } }) => ({
    root: css`
      margin: ${size.s} 0;
      color: ${color.text.subdued};
      font-size: ${font.size.xs};
      line-height: ${font.lineHeight.xs};
    `,
    icon: css`
      margin-inline-end: ${size.xs};
      vertical-align: -0.125em;
    `,
  })
);

export const context = definePrimitive<ContextNode, typeof contextSchema>({
  type: 'context',
  schema: contextSchema,
  catalog: {
    type: 'context',
    purpose: 'A line of small, secondary facts under a heading or a section.',
    useWhen: [
      'The message has a status, owner, source, or time worth noting but not leading with.',
    ],
    avoidWhen: ['The facts are the point of the message. Use `markdown`.'],
    example,
  },
  icon,
  examples: [
    example,
    { type: 'context', items: [{ text: 'Updated 5 minutes ago' }] },
    badgeExample,
    iconExample,
  ],
  renderers: {
    react: (node, { context: renderContext }) => (
      <p {...nodeAnchor(renderContext, node)} className={classNames(renderContext, handles.root)}>
        {node.items.map((item, index) => {
          const previous = node.items[index - 1];
          // Badges stand apart by their margin; plain facts are split by dots.
          const separator =
            previous && !previous.badge && !item.badge ? SEPARATOR : previous ? ' ' : '';
          const text = (
            <>
              {item.icon && (
                <IconGlyph icon={item.icon} className={classNames(renderContext, handles.icon)} />
              )}
              {itemText(item, (time) => relativeTime(time))}
            </>
          );
          return (
            <Fragment key={index}>
              {separator}
              {item.badge ? (
                <span className={classNames(renderContext, ...badgeHandles(item.badge))}>
                  {text}
                </span>
              ) : (
                text
              )}
            </Fragment>
          );
        })}
      </p>
    ),
    text: ({ items }) => joinedItems(items, SEPARATOR),
    markdown: ({ items }) => md.paragraph(joinedItems(items, SEPARATOR)),
    slack: contextSlackRenderer,
  },
});
