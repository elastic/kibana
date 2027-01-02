/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLACK_LIMITS, bold, clampEscapedMrkdwn } from '@elastic/isomer-sdk/slack';

import { slackBadgeText, type SlackSectionBlock } from '../../lib';
import { fieldEntries } from './field_entries';
import type { FieldsNode } from './fields';

/** One section, a `mrkdwn` field per item: the label in bold over its value. */
export const fieldsSlackRenderer = (node: FieldsNode): SlackSectionBlock => ({
  type: 'section',
  fields: fieldEntries(node).map(({ label, value, badge }) => {
    const heading = `${bold(label)}\n`;
    return {
      type: 'mrkdwn',
      text: `${heading}${clampEscapedMrkdwn(
        slackBadgeText(value, badge),
        SLACK_LIMITS.sectionFieldChars - heading.length
      )}`,
      // Plain text must not trigger Slack's automatic `@here`/`#channel` parsing.
      verbatim: true,
    };
  }),
});
