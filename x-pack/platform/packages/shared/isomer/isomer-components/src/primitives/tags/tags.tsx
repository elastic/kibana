/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PrimitiveNode } from '@elastic/isomer-sdk';
import { nodeAnchor, z } from '@elastic/isomer-sdk';
import { fromChildren } from '@elastic/isomer-sdk/author';
import { md } from '@elastic/isomer-sdk/markdown';
import { classNames, isomerDistillery } from '@kbn/isomer-theme';

import {
  badgeHandles,
  componentIcon,
  definePrimitive,
  oneLine,
  plainText,
  tagSchema,
} from '../../lib';
import { tagsSlackRenderer } from './tags_slack';

const itemSchema = z
  .object({
    title: plainText(200)
      .optional()
      .describe('Leads the item in bold, on a line of its own, such as a proposed action.'),
    tags: z.array(tagSchema).max(5).optional().describe('Tags, in order. Up to 5.'),
    text: plainText(500).optional().describe('Plain text after the tags.'),
  })
  .strict()
  .refine(({ title, tags: itemTags, text }) => Boolean(title || itemTags?.length || text), {
    error: 'must have a title, a tag or text',
  })
  .describe('An item, with at least one of `title`, `tags` or `text`.');

const tagsSchema = z.object({
  type: z.literal('tags'),
  list: z.boolean().optional().describe('Draws the items as a bulleted list.'),
  items: fromChildren(
    'item',
    z.array(itemSchema).min(1).max(20).describe('The items, each a line or two. 1 to 20.'),
    { text: 'text' }
  ),
});

/** Lines of tags, each optionally led by a bold title and followed by text. */
export type TagsNode = z.infer<typeof tagsSchema> & PrimitiveNode;

type TagsItem = TagsNode['items'][number];

const example: TagsNode = {
  type: 'tags',
  items: [
    {
      tags: [
        { text: 'Critical', badge: 'danger' },
        { text: 'Open', badge: 'primary' },
      ],
    },
  ],
};

// Two rounded tags on a line.
const icon = componentIcon(
  ({ accent, muted }) =>
    `<rect x="1.75" y="5.25" width="6" height="5.5" rx="1.5" stroke="${accent}"/><rect x="9.25" y="5.25" width="5" height="5.5" rx="1.5" stroke="${muted}"/>`
);

const { handles } = isomerDistillery.createStyleModule(
  'componentsTags',
  ({ css, tokens: { color, font, size } }) => ({
    root: css`
      margin: ${size.m} 0;
      padding: 0;
      font-size: ${font.size.s};
      line-height: ${font.lineHeight.m};
    `,
    list: css`
      padding-inline-start: ${size.l};
    `,
    item: css`
      margin: 0 0 ${size.s};

      &:last-child {
        margin-bottom: 0;
      }
    `,
    title: css`
      display: block;
      color: ${color.text.heading};
      font-weight: ${font.weight.bold};
    `,
    text: css`
      color: ${color.text.paragraph};
    `,
  })
);

const plainItem = ({ title, tags = [], text }: TagsItem): string =>
  [title, tags.map((tag) => oneLine(tag.text)).join(' · '), text]
    .map((part) => (part ? oneLine(part) : ''))
    .filter(Boolean)
    .join(' — ');

const markdownItem = ({ title, tags = [], text }: TagsItem) =>
  md.paragraph(
    ...(title ? [md.strong(oneLine(title)), ...(tags.length > 0 || text ? [md.break()] : [])] : []),
    ...tags.flatMap((tag, index) => [...(index > 0 ? [' '] : []), md.code(oneLine(tag.text))]),
    ...(text ? [tags.length > 0 ? ' ' : '', oneLine(text)] : [])
  );

export const tags = definePrimitive<TagsNode, typeof tagsSchema>({
  type: 'tags',
  schema: tagsSchema,
  catalog: {
    type: 'tags',
    purpose:
      'Short colored labels on a line, such as a severity and a status, or a list of items each with its tags.',
    useWhen: [
      'A few states or categories should stand out at a glance.',
      'Each item of a list carries a level, such as a proposed action and its confidence.',
    ],
    avoidWhen: [
      'Each value needs a label. Use `fields`.',
      'The facts are secondary to the message. Use `context`.',
    ],
    example,
  },
  icon,
  examples: [
    example,
    {
      type: 'tags',
      items: [
        {
          title: 'Roll back checkout to v2.14.2',
          tags: [
            { text: 'High confidence', badge: 'success' },
            { text: 'Low impact', badge: 'neutral' },
          ],
        },
        {
          title: 'Raise the connection pool limit',
          tags: [
            { text: 'Medium confidence', badge: 'warning' },
            { text: 'Low impact', badge: 'neutral' },
          ],
        },
      ],
    },
    {
      type: 'tags',
      list: true,
      items: [
        { tags: [{ text: 'checkout' }], text: 'p99 latency rose from 300 ms to 2 s.' },
        { tags: [{ text: 'payments' }], text: 'Unaffected.' },
      ],
    },
  ],
  renderers: {
    react: (node, { context }) => {
      const Root = node.list ? 'ul' : 'div';
      const Item = node.list ? 'li' : 'div';
      return (
        <Root
          {...nodeAnchor(context, node)}
          className={classNames(context, handles.root, ...(node.list ? [handles.list] : []))}
        >
          {node.items.map(({ title, tags: itemTags = [], text }, index) => (
            <Item key={index} className={classNames(context, handles.item)}>
              {title && (
                <strong className={classNames(context, handles.title)}>{oneLine(title)}</strong>
              )}
              {itemTags.map(({ text: tagText, badge }, tagIndex) => (
                <span
                  key={tagIndex}
                  className={classNames(context, ...badgeHandles(badge ?? 'neutral'))}
                >
                  {oneLine(tagText)}
                </span>
              ))}
              {text && <span className={classNames(context, handles.text)}>{oneLine(text)}</span>}
            </Item>
          ))}
        </Root>
      );
    },
    text: ({ list, items }) =>
      items.map((item) => `${list ? '- ' : ''}${plainItem(item)}`).join('\n'),
    markdown: ({ list, items }) =>
      list ? md.list(items.map(markdownItem)) : items.map(markdownItem),
    slack: tagsSlackRenderer,
  },
});
