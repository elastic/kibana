/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { EuiIcon, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { formatStartTime } from '../../../utils/format_start_time';

const TICK_MS = 5000;

/** How long ago, as short as the line is: "15 s ago", "3 min ago". */
export const formatAgo = (elapsedMs: number): string => {
  const seconds = Math.max(0, Math.round(elapsedMs / 1000));
  if (seconds < 60) {
    return i18n.translate('xpack.digitalExperience.sessions.updatedAt.secondsAgo', {
      defaultMessage: '{count} s ago',
      values: { count: seconds },
    });
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return i18n.translate('xpack.digitalExperience.sessions.updatedAt.minutesAgo', {
      defaultMessage: '{count} min ago',
      values: { count: minutes },
    });
  }
  return i18n.translate('xpack.digitalExperience.sessions.updatedAt.hoursAgo', {
    defaultMessage: '{count} h ago',
    values: { count: Math.floor(minutes / 60) },
  });
};

/** When the list was last read, as the list is only as fresh as that. */
export function SessionsUpdatedAt({
  updatedAt,
  timeZone,
}: {
  updatedAt: number | undefined;
  timeZone: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  if (updatedAt === undefined) {
    return null;
  }
  return (
    <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceSessionsUpdatedAt">
      <EuiIcon type="clock" size="s" aria-hidden={true} />{' '}
      {i18n.translate('xpack.digitalExperience.sessions.updatedAt.label', {
        defaultMessage: 'Updated {time} · {ago}',
        values: {
          time: formatStartTime(updatedAt, timeZone, now),
          ago: formatAgo(now - updatedAt),
        },
      })}
    </EuiText>
  );
}
