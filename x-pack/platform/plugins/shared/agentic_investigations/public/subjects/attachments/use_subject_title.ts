/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import {
  getLoadedSlackEmoji,
  hasSlackShortcode,
  loadSlackEmoji,
  replaceSlackEmoji,
  type SlackEmojiTable,
} from '@kbn/slack-emoji';
import { getSubjectTitle, type SubjectRowData } from './subject_title';

const NO_EMOJI: SlackEmojiTable = new Map();

/**
 * What a subject is called in one line, as `getSubjectTitle` names it. A Slack thread's summary is
 * stored as Slack sent it, so its emoji shortcodes are converted here. Once the emoji table has
 * loaded it is used straight away. Before the first load finishes, or if it fails, shortcodes are
 * dropped so none shows as raw text; a later title retries the load. A summary that is only
 * dropped shortcodes falls back to the title of a thread without one (its channel). Titles without
 * shortcodes never load the table or update state, so subject rows and tree nodes render once.
 */
export const useSubjectTitle = (subject: SubjectRowData | undefined): string => {
  const title = subject ? getSubjectTitle(subject) : '';
  const hasShortcode = subject?.type === 'slack_thread' && hasSlackShortcode(title);
  const [emoji, setEmoji] = useState(getLoadedSlackEmoji);

  useEffect(() => {
    if (!hasShortcode || emoji !== undefined) {
      return;
    }
    let isCurrent = true;
    loadSlackEmoji().then(
      (table) => {
        if (isCurrent) setEmoji(table);
      },
      // The shortcodes stay dropped; the loader clears its cache, so a later title retries.
      () => undefined
    );
    return () => {
      isCurrent = false;
    };
  }, [hasShortcode, emoji]);

  if (!subject || !hasShortcode) {
    return title;
  }
  return (
    replaceSlackEmoji(title, emoji ?? NO_EMOJI) ||
    getSubjectTitle({ ...subject, summary: undefined })
  );
};
