/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getDefaultEuiMarkdownPlugins, EuiMarkdownFormat } from '@elastic/eui';
import type { Plugin as MarkdownPlugin } from 'unified';
import type { RemarkTokenizer } from '@elastic/eui';
import React from 'react';
import { HIGHLIGHT_TOKEN } from '../../utils/highlight_matches';

/**
 * Markdown component, with a plugin that supports highlighting text wrapped in double equals tokens
 */
export const MarkdownWithHighlight = React.memo(
  ({
    markdownContent,
    openLinksInNewTab = false,
  }: {
    markdownContent: string;
    openLinksInNewTab?: boolean;
  }) => {
    const { parsingPlugins, processingPlugins } = getMarkdownPlugins(openLinksInNewTab);

    return (
      <EuiMarkdownFormat
        textSize="relative"
        color="inherit"
        parsingPluginList={parsingPlugins}
        processingPluginList={processingPlugins}
      >
        {markdownContent}
      </EuiMarkdownFormat>
    );
  }
);

type DefaultMarkdownPlugins = ReturnType<typeof getDefaultEuiMarkdownPlugins>;

interface MarkdownPlugins {
  parsingPlugins: Array<DefaultMarkdownPlugins['parsingPlugins'][number] | MarkdownPlugin>;
  processingPlugins: DefaultMarkdownPlugins['processingPlugins'];
}

// The plugins don't depend on the content, so every item shares one list per link mode.
const markdownPlugins = new Map<boolean, MarkdownPlugins>();

const getMarkdownPlugins = (openLinksInNewTab: boolean): MarkdownPlugins => {
  const cached = markdownPlugins.get(openLinksInNewTab);
  if (cached) {
    return cached;
  }

  const { parsingPlugins, processingPlugins } = getDefaultEuiMarkdownPlugins({
    exclude: ['tooltip', 'lineBreaks', 'linkValidator'],
    processingConfig: openLinksInNewTab ? { linkProps: { target: '_blank' } } : undefined,
  });

  processingPlugins[1][1].components.highlightPlugin = highlightProcessorPlugin;

  const plugins = {
    parsingPlugins: [...parsingPlugins, highlightParsingPlugin],
    processingPlugins,
  };
  markdownPlugins.set(openLinksInNewTab, plugins);
  return plugins;
};

const highlightProcessorPlugin = ({ content, ...props }: { content: string }) => (
  <mark {...props}>{content}</mark>
);

const highlightParsingPlugin: MarkdownPlugin = function (this) {
  const Parser = this.Parser;
  const tokenizers = Parser.prototype.inlineTokenizers;
  const methods = Parser.prototype.inlineMethods;

  tokenizeHighlight.locator = (value: string, fromIndex: number) => {
    return value.indexOf(HIGHLIGHT_TOKEN, fromIndex);
  };

  tokenizers.highlight = tokenizeHighlight;
  methods.splice(methods.indexOf('text'), 0, 'highlight');
};

const tokenizeHighlight: RemarkTokenizer = function (eat, value, silent) {
  const pattern = new RegExp(`^${HIGHLIGHT_TOKEN}(.*?)${HIGHLIGHT_TOKEN}`);
  const match = value.match(pattern);
  if (!match) return false;

  if (silent) return true;

  const [fullMatch, content] = match;
  return eat(fullMatch)({
    type: 'highlightPlugin',
    content,
  });
};
