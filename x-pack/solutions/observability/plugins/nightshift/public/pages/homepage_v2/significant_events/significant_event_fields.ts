/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';

const MAX_SOURCES_SHOWN = 2;

/** "Checkout logs, Payments logs +1": the first sources by title, then how many more. */
export const summarizeSources = (titles: string[]): string => {
  const unique = [...new Set(titles)];
  const shown = unique.slice(0, MAX_SOURCES_SHOWN).join(', ');
  const more = unique.length - MAX_SOURCES_SHOWN;
  return more > 0 ? `${shown} +${more}` : shown;
};

/** "5 minutes ago", or an empty string for a value that is not a date. */
export const formatRelativeTime = (timestamp: string | undefined): string => {
  const time = timestamp ? moment(timestamp, moment.ISO_8601) : undefined;
  return time?.isValid() ? time.fromNow() : '';
};
