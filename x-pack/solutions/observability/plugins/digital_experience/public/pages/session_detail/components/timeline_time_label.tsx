/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import moment from 'moment-timezone';
import { css } from '@emotion/react';
import { EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useFormatters } from '../../../hooks/use_formatters';

/** The day as a short month and day, in the order of the user's language, in the configured time zone. */
const shortDateOf = (ms: number, timeZone: string): string => {
  try {
    return new Intl.DateTimeFormat(i18n.getLocale(), {
      month: 'short',
      day: 'numeric',
      timeZone,
    }).format(ms);
  } catch {
    // A time zone or locale this browser doesn't know.
    return moment(ms).tz(timeZone).format('MMM D');
  }
};

/** A time on either side of the bar: the time of day, and the day under it, as a session can cross midnight. */
export function TimeLabel({ valueMs, align }: { valueMs: number; align: 'start' | 'end' }) {
  const { timeZone } = useFormatters();
  return (
    <EuiText
      size="xs"
      textAlign={align === 'start' ? 'right' : 'left'}
      data-test-subj={`digitalExperienceTimeline${align === 'start' ? 'Start' : 'End'}`}
      css={css({ whiteSpace: 'nowrap', lineHeight: 1.3 })}
    >
      <div>{moment(valueMs).tz(timeZone).format('HH:mm:ss')}</div>
      <div css={css({ opacity: 0.7 })}>{shortDateOf(valueMs, timeZone)}</div>
    </EuiText>
  );
}
