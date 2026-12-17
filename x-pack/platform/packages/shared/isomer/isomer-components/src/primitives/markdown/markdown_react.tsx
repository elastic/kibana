/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { nodeAnchor } from '@elastic/isomer-sdk';
import { md } from '@elastic/isomer-sdk/markdown';
import { renderMarkdownContent } from '@elastic/isomer-sdk/react';
import { classNames } from '@kbn/isomer-theme';

import { lineClampHandle } from '../../lib';
import type { MarkdownNode } from './markdown';
import { markdownElementHandles, markdownRoot } from './markdown_styles';

export const markdownReactRenderer = (
  node: MarkdownNode,
  { context }: { context: StyledRenderContext }
) => (
  <div
    {...nodeAnchor(context, node)}
    className={classNames(context, markdownRoot, lineClampHandle(node.lines))}
  >
    {renderMarkdownContent(md.authored(node.text), {
      className: (element) => classNames(context, ...markdownElementHandles(element)),
    })}
  </div>
);
