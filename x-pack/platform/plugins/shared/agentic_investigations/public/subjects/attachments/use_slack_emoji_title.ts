/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import {
  hasSlackShortcode,
  loadSlackEmoji,
  replaceSlackEmoji,
  type SlackEmojiTable,
} from '@kbn/slack-emoji';
import type { SubjectRowData } from './subject_title';

const NO_EMOJI: SlackEmojiTable = new Map();

/**
 * A subject's title with Slack emoji in place of their shortcodes. A Slack thread's summary is
 * stored as Slack sent it, with shortcodes, so it is converted when shown. Until the emoji table
 * loads, or if it cannot, shortcodes are dropped so none shows as raw text.
 */
export const useSlackEmojiTitle = (
  title: string,
  subject: Pick<SubjectRowData, 'type'> | undefined
): string => {
  const hasShortcode = subject?.type === 'slack_thread' && hasSlackShortcode(title);
  const [emoji, setEmoji] = useState<SlackEmojiTable>();

  useEffect(() => {
    if (!hasShortcode || emoji !== undefined) {
      return;
    }
    let isMounted = true;
    loadSlackEmoji().then(
      (table) => {
        if (isMounted) setEmoji(table);
      },
      // Without the table the title keeps its shortcodes dropped; the next title retries the load.
      () => undefined
    );
    return () => {
      isMounted = false;
    };
  }, [hasShortcode, emoji]);

  return hasShortcode
    ? replaceSlackEmoji(title, emoji ?? NO_EMOJI)
        .replace(/\s+/g, ' ')
        .trim()
    : title;
};
