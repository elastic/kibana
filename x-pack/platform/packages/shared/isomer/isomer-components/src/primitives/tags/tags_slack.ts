/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Renderers } from '@elastic/isomer-sdk';
import type { SlackRichTextInline, SlackRichTextSection } from '@elastic/isomer-sdk/slack';

import { oneLine, slackTag, type ComponentsPackTypes } from '../../lib';
import type { TagsNode } from './tags';

const itemSection = (
  { title, tags = [], text }: TagsNode['items'][number],
  gap: boolean
): SlackRichTextSection => {
  const elements: SlackRichTextInline[] = [
    ...(title
      ? [
          {
            type: 'text' as const,
            text: `${oneLine(title)}${tags.length > 0 || text ? '\n' : ''}`,
            style: { bold: true },
          },
        ]
      : []),
    ...tags.flatMap((tag, index): SlackRichTextInline[] => [
      ...(index > 0 ? [{ type: 'text' as const, text: ' ' }] : []),
      slackTag(tag),
    ]),
    ...(text
      ? [{ type: 'text' as const, text: `${tags.length > 0 ? '  ' : ''}${oneLine(text)}` }]
      : []),
    // Sections in one block share no gap, so a blank line sets titled items apart.
    ...(gap ? [{ type: 'text' as const, text: '\n' }] : []),
  ];
  return { type: 'rich_text_section', elements };
};

export const tagsSlackRenderer: Renderers<TagsNode, ComponentsPackTypes>['slack'] = ({
  list,
  items,
}) => {
  const titled = items.some(({ title }) => title);
  const sections = items.map((item, index) =>
    itemSection(item, !list && titled && index < items.length - 1)
  );
  return {
    type: 'rich_text',
    elements: list ? [{ type: 'rich_text_list', style: 'bullet', elements: sections }] : sections,
  };
};
