/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiBasicTable, EuiText } from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { CrashGroupKind } from '../../../../common/mobile/crash_groups';
import type { MobileSessionEventKind, SessionTimelineEvent } from '../../../../common/sessions';
import type { MobileCrash } from '../../../../common/types/mobile';
import { formatDurationMs } from '../../../utils/format_duration';
import { urlWithoutQuery } from '../../session_detail/utils/visit_activity';
import { CRASH_KIND_LABELS, type CrashKindLabels } from './crash_kind_labels';

type CrashTimelineKind = MobileSessionEventKind | 'crash';

const EVENT_KIND_LABELS: Record<MobileSessionEventKind, string> = {
  screen: i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.screen', {
    defaultMessage: 'Screen',
  }),
  tap: i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.tap', {
    defaultMessage: 'Tap',
  }),
  request: i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.request', {
    defaultMessage: 'Request',
  }),
  error: i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.error', {
    defaultMessage: 'Error',
  }),
  log: i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.log', {
    defaultMessage: 'Log',
  }),
};

const KIND_COLORS: Partial<Record<CrashTimelineKind, string>> = {
  error: 'warning',
  crash: 'danger',
};

const WHEN_LABEL = i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.when', {
  defaultMessage: 'When',
});

const EVENT_LABEL = i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.event', {
  defaultMessage: 'Event',
});

const DETAIL_LABEL = i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.detail', {
  defaultMessage: 'Detail',
});

/** How long before the crash, at the precision that matters at that distance, e.g. "4 min 15 s". */
export const formatBefore = (ms: number): string => {
  const seconds = Math.round(Math.max(0, ms) / 1_000);
  if (ms < 1_000) {
    return i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.beforeMs', {
      defaultMessage: '{ms} ms before',
      values: { ms: Math.round(Math.max(0, ms)) },
    });
  }
  if (seconds < 60) {
    return i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.beforeSeconds', {
      defaultMessage: '{seconds} s before',
      values: { seconds },
    });
  }
  if (seconds < 3_600) {
    return i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.beforeMinutes', {
      defaultMessage: '{minutes} min {seconds} s before',
      values: { minutes: Math.floor(seconds / 60), seconds: seconds % 60 },
    });
  }
  return i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.beforeHours', {
    defaultMessage: '{hours} h {minutes} min before',
    values: { hours: Math.floor(seconds / 3_600), minutes: Math.floor((seconds % 3_600) / 60) },
  });
};

interface TimelineRow {
  id: string;
  kind: CrashTimelineKind;
  /** How long before the crash; 0 for the crash. */
  beforeMs: number;
  name: string;
  page: string | null;
  detail: string | null;
  statusCode: number | null;
  /** A request's. */
  durationMs: number | null;
}

const isMobileKind = (kind: SessionTimelineEvent['kind']): kind is MobileSessionEventKind =>
  kind in EVENT_KIND_LABELS;

const toRows = (
  events: SessionTimelineEvent[],
  crash: MobileCrash,
  { timelineBadge }: CrashKindLabels
): TimelineRow[] => {
  const crashMs = Date.parse(crash.time);
  return [
    ...events.flatMap(({ kind, ...event }, index) => {
      if (!isMobileKind(kind)) {
        return [];
      }
      return [
        {
          id: `${index}`,
          kind,
          beforeMs: crashMs - Date.parse(event.timestamp),
          name: event.name,
          // A screen's name is its page, as is a tap's without a widget name.
          page: kind === 'screen' || event.page === event.name ? null : event.page,
          detail: kind === 'request' && event.detail ? urlWithoutQuery(event.detail) : event.detail,
          statusCode: event.statusCode ?? null,
          durationMs: event.durationMs ?? null,
        },
      ];
    }),
    {
      id: 'crash',
      kind: 'crash',
      beforeMs: 0,
      name: crash.type ?? timelineBadge,
      page: null,
      // The flyout's header shows the message.
      detail: null,
      statusCode: null,
      durationMs: null,
    },
  ];
};

const columns = ({
  timelineBadge,
  timelineMoment,
}: CrashKindLabels): Array<EuiBasicTableColumn<TimelineRow>> => [
  {
    field: 'beforeMs',
    name: WHEN_LABEL,
    width: '11em',
    className: 'eui-textNoWrap',
    render: (beforeMs: number) => (beforeMs === 0 ? timelineMoment : formatBefore(beforeMs)),
  },
  {
    field: 'kind',
    name: EVENT_LABEL,
    width: '7em',
    render: (kind: CrashTimelineKind) => (
      <EuiBadge color={KIND_COLORS[kind] ?? 'hollow'}>
        {kind === 'crash' ? timelineBadge : EVENT_KIND_LABELS[kind]}
      </EuiBadge>
    ),
  },
  {
    field: 'name',
    name: DETAIL_LABEL,
    render: (name: string, { detail, page, statusCode, durationMs }: TimelineRow) => (
      <div className="eui-textTruncate">
        <EuiText size="xs" className="eui-textTruncate">
          <strong title={name}>{name}</strong>
          {statusCode !== null && (
            <>
              {' '}
              <EuiBadge color={statusCode >= 400 ? 'danger' : 'hollow'}>{statusCode}</EuiBadge>
            </>
          )}
          {durationMs !== null && (
            <span data-test-subj="digitalExperienceMobileCrashTimelineDuration">
              {' '}
              {formatDurationMs(durationMs)}
            </span>
          )}{' '}
          {detail && <span title={detail}>{detail}</span>}
        </EuiText>
        {page && (
          <EuiText
            size="xs"
            color="subdued"
            className="eui-textTruncate"
            title={page}
            data-test-subj="digitalExperienceMobileCrashTimelinePage"
          >
            {page}
          </EuiText>
        )}
      </div>
    ),
  },
];

/**
 * What the latest crash's or freeze's session did before it, oldest first, the crash or freeze as
 * its last row.
 */
export function CrashTimeline({
  events,
  crash,
  kind = 'crashes',
}: {
  events: SessionTimelineEvent[];
  crash: MobileCrash;
  kind?: CrashGroupKind;
}) {
  const labels = CRASH_KIND_LABELS[kind];
  return (
    <EuiBasicTable<TimelineRow>
      tableCaption={labels.timelineCaption}
      items={toRows(events, crash, labels)}
      itemId="id"
      columns={columns(labels)}
      compressed
      data-test-subj="digitalExperienceMobileCrashTimeline"
    />
  );
}
