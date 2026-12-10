/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiIconTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';

interface Stamped {
  meta?: Record<
    string,
    {
      observation?: { seen_at: string };
      by_source?: Array<{ seen_at: string }>;
      last_set?: { at: string };
    }
  >;
  created?: { at: string };
  accepted?: { at: string };
  last_seen_at?: string;
}

const latest = (times: Array<string | undefined>): string | undefined =>
  times
    .filter((time): time is string => Boolean(time) && Number.isFinite(Date.parse(time as string)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];

/**
 * When a field of a team or service last changed or was last reported: the newest of the time a
 * person or script set it and each source's latest observation. A field nothing has stamped
 * falls back to when the record was last seen, accepted or created.
 */
export const fieldUpdatedAt = (record: Stamped | undefined, field: string): string | undefined => {
  if (!record) {
    return undefined;
  }
  const meta = record.meta?.[field];
  return (
    latest([
      meta?.last_set?.at,
      meta?.observation?.seen_at,
      ...(meta?.by_source ?? []).map(({ seen_at: seenAt }) => seenAt),
    ]) ?? latest([record.last_seen_at, record.accepted?.at, record.created?.at])
  );
};

const format = (at: string): string =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(at)
  );

/** A small (i): "Last updated" with the full date and time, and who or what wrote it. */
export const LastUpdatedTip = ({
  at,
  by,
  testSubject,
}: {
  at?: string;
  by?: string;
  testSubject: string;
}) => (
  <EuiIconTip
    type="info"
    color="subdued"
    size="s"
    aria-label={i18n.translate('xpack.nightshift.lastUpdated.aria', {
      defaultMessage: 'When this was last updated',
    })}
    content={
      at
        ? by
          ? i18n.translate('xpack.nightshift.lastUpdated.atBy', {
              defaultMessage: 'Last updated {when} by {by}',
              values: { when: format(at), by },
            })
          : i18n.translate('xpack.nightshift.lastUpdated.at', {
              defaultMessage: 'Last updated {when}',
              values: { when: format(at) },
            })
        : i18n.translate('xpack.nightshift.lastUpdated.never', {
            defaultMessage: 'Never updated',
          })
    }
    anchorProps={{ 'data-test-subj': testSubject }}
  />
);
