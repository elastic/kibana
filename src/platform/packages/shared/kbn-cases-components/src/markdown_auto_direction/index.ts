/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { css } from '@emotion/react';
import type { Plugin } from 'unified';
import type { Node } from 'unist';

type MarkdownNode = Node & { children?: MarkdownNode[] };

const AUTO_DIRECTION_NODES = new Set(['paragraph', 'heading', 'list', 'tableCell']);

const setAutoDirection = (node: MarkdownNode, parent?: MarkdownNode) => {
  // The browser ignores descendants that have their own `dir` when it resolves `dir="auto"`, so a
  // paragraph inside a list item must not have one. Otherwise the list markers stay on the left.
  const isListItemText = node.type === 'paragraph' && parent?.type === 'listItem';

  if (AUTO_DIRECTION_NODES.has(node.type) && !isListItemText) {
    const data = (node.data ?? {}) as { hProperties?: Record<string, unknown> };
    node.data = { ...data, hProperties: { ...data.hProperties, dir: 'auto' } };
  }

  node.children?.forEach((child) => setAutoDirection(child, node));
};

/**
 * Markdown parsing plugin that lets the browser pick the text direction of each block from its content.
 */
export const markdownAutoDirectionPlugin: Plugin = () => (tree) => setAutoDirection(tree);

/**
 * Makes the text area of `EuiMarkdownEditor` pick the text direction of each line from its content.
 */
export const markdownEditorAutoDirectionCss = css`
  .euiMarkdownEditorTextArea {
    unicode-bidi: plaintext;
  }
`;
