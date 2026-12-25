/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_LIMITS, clampEscapedMrkdwn, escapeMrkdwn } from '@elastic/isomer-sdk/slack';

import { oneLine, slackBadgeText, slackIconText, type SlackContextBlock } from '../../lib';
import type { ContextNode } from './context';
import { absoluteTime, joinedItems } from './context_items';

const SLACK_SEPARATOR = '  ·  ';

/** Slack writes the time relative to each reader's clock, with the absolute time as its fallback. */
const slackDate = (time: string): string =>
  `<!date^${Math.floor(Date.parse(time) / 1000)}^{ago}|${escapeMrkdwn(absoluteTime(time))}>`;

const withDates = ({ items }: ContextNode): string =>
  items
    .map(({ text, time }) =>
      time ? `${escapeMrkdwn(oneLine(text))} ${slackDate(time)}` : escapeMrkdwn(oneLine(text))
    )
    .join(SLACK_SEPARATOR);

const mrkdwn = (node: ContextNode): string => {
  const marked = {
    ...node,
    items: node.items.map((item) => ({
      ...item,
      text: slackBadgeText(slackIconText(item.text, item.icon), item.badge),
    })),
  };
  const dated = marked.items.some(({ time }) => time) ? withDates(marked) : undefined;
  // A clamp could cut a date token, so a line too long for its tokens falls back to absolute times.
  return dated !== undefined && dated.length <= SLACK_LIMITS.contextElementChars
    ? dated
    : clampEscapedMrkdwn(
        joinedItems(marked.items, SLACK_SEPARATOR),
        SLACK_LIMITS.contextElementChars
      );
};

export const contextSlackRenderer = (node: ContextNode): SlackContextBlock => ({
  type: 'context',
  elements: [
    {
      type: 'mrkdwn',
      text: mrkdwn(node),
      // Plain text must not trigger Slack's automatic `@here`/`#channel` parsing.
      verbatim: true,
    },
  ],
});
