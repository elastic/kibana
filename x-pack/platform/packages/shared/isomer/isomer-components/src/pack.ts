/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { definePrimitivePack } from '@elastic/isomer-sdk';
import { isomerPackDistillery } from '@kbn/isomer-theme';
import type {
  ActionsNode,
  CodeNode,
  ContextNode,
  DisclosureNode,
  DividerNode,
  FieldsNode,
  HeaderNode,
  LinkNode,
  MarkdownNode,
  PanelNode,
  QuoteNode,
  SectionNode,
  TableNode,
  TagsNode,
} from './primitives';
import {
  actions,
  code,
  context,
  disclosure,
  divider,
  fields,
  header,
  link,
  markdown,
  panel,
  quote,
  section,
  table,
  tags,
} from './primitives';
import { codeCopyEnhancement } from './primitives/code';
import { tableSortEnhancement } from './primitives/table';

export const componentsPrimitives = [
  markdown,
  header,
  section,
  panel,
  disclosure,
  context,
  divider,
  quote,
  actions,
  link,
  fields,
  tags,
  code,
  table,
] as const;

/** A node of any of the pack's primitives, one per entry of {@link componentsPrimitives}. */
export type ComponentsNode =
  | MarkdownNode
  | HeaderNode
  | SectionNode
  | PanelNode
  | DisclosureNode
  | ContextNode
  | DividerNode
  | QuoteNode
  | ActionsNode
  | LinkNode
  | FieldsNode
  | TagsNode
  | CodeNode
  | TableNode;

/** Kibana's content and layout primitives. */
export const componentsPack = definePrimitivePack({
  id: 'components',
  primitives: componentsPrimitives,
  distillery: isomerPackDistillery,
  enhancements: [codeCopyEnhancement, tableSortEnhancement],
  authoring: {
    groups: [
      { title: 'Narrative and content', types: ['markdown'] },
      {
        title: 'Message layout',
        types: [
          'header',
          'section',
          'panel',
          'disclosure',
          'context',
          'divider',
          'quote',
          'actions',
          'link',
        ],
      },
      { title: 'Data', types: ['fields', 'tags', 'code', 'table'] },
    ],
  },
});
