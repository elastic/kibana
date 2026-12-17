/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@elastic/isomer-sdk';
import type { SlackRichTextInline, SlackTagColor } from '@elastic/isomer-sdk/slack';

import { BADGE_COLORS, type BadgeColor } from './badge';
import { oneLine, plainText } from './plain_text';

export const tagSchema = z
  .object({
    text: plainText(50).describe('The tag, in plain text, such as "Critical" or a service name.'),
    badge: z
      .enum(BADGE_COLORS)
      .optional()
      .describe(
        "The tag's color, such as for a severity or a status; `active` marks work under way. Without one, it is neutral."
      ),
  })
  .strict();

export type Tag = z.infer<typeof tagSchema>;

const SLACK_TAG_COLORS: Record<BadgeColor, SlackTagColor | undefined> = {
  hollow: undefined,
  subdued: 'gray',
  neutral: 'gray',
  primary: 'blue',
  success: 'green',
  warning: 'yellow',
  risk: 'orange',
  danger: 'red',
  active: 'purple',
};

export const slackTag = ({ text, badge }: Tag): SlackRichTextInline => {
  const color = badge && SLACK_TAG_COLORS[badge];
  return { type: 'tag', text: oneLine(text), ...(color && { color }) };
};
