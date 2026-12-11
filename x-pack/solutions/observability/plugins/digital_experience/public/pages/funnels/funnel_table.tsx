/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBasicTable,
  EuiButtonEmpty,
  EuiLink,
  EuiPopover,
  EuiText,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { FunnelStepStats } from '../../../common/funnel';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, FUNNEL_EBT_ELEMENTS } from '../../ebt_constants';
import { useFormatters } from '../../hooks/use_formatters';
import { formatSessionDuration } from '../../utils/format_session_duration';

/** The sessions that stopped before a step, each with a link to its replay. */
function DroppedSessions({
  step,
  sessionHref,
}: {
  step: FunnelStepStats;
  sessionHref: (sessionId: string) => string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <EuiPopover
      aria-label={i18n.translate('xpack.digitalExperience.funnels.droppedPopoverLabel', {
        defaultMessage: 'Sessions that dropped before {step}',
        values: { step: step.label },
      })}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="leftCenter"
      button={
        <EuiButtonEmpty
          size="xs"
          iconType="play"
          data-test-subj="digitalExperienceFunnelDroppedSessions"
          onClick={() => setIsOpen((open) => !open)}
        >
          {i18n.translate('xpack.digitalExperience.funnels.viewDropped', {
            defaultMessage: 'View sessions',
          })}
        </EuiButtonEmpty>
      }
    >
      <EuiText size="s" css={{ maxWidth: 360 }}>
        <p>
          {i18n.translate('xpack.digitalExperience.funnels.droppedIntro', {
            defaultMessage:
              'Recent sessions that completed the previous step and stopped before "{step}". Open one to watch what happened.',
            values: { step: step.label },
          })}
        </p>
        <ul>
          {step.droppedSessionIds.map((sessionId) => (
            <li key={sessionId}>
              <EuiLink
                href={sessionHref(sessionId)}
                data-test-subj="digitalExperienceFunnelDroppedSession"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSION,
                  element: FUNNEL_EBT_ELEMENTS.DROPPED_SESSION,
                })}
              >
                {sessionId}
              </EuiLink>
            </li>
          ))}
        </ul>
      </EuiText>
    </EuiPopover>
  );
}

/** The funnel as a table: the sessions, conversion, drop-off and time between steps. */
export function FunnelTable({
  steps,
  sessionHref,
  isLoading,
}: {
  steps: FunnelStepStats[];
  sessionHref: (sessionId: string) => string;
  isLoading: boolean;
}) {
  const { formatNumber, formatPercent } = useFormatters();
  const columns: Array<EuiBasicTableColumn<FunnelStepStats>> = [
    {
      name: i18n.translate('xpack.digitalExperience.funnels.table.step', { defaultMessage: 'Step' }),
      render: ({ label }: FunnelStepStats) => label,
    },
    {
      field: 'sessions',
      name: i18n.translate('xpack.digitalExperience.funnels.table.sessions', {
        defaultMessage: 'Sessions',
      }),
      align: 'right',
      render: (sessions: number) => formatNumber(sessions),
    },
    {
      field: 'conversionFromStart',
      name: i18n.translate('xpack.digitalExperience.funnels.table.fromStart', {
        defaultMessage: 'Of the first step',
      }),
      align: 'right',
      render: (share: number) => formatPercent(share),
    },
    {
      field: 'conversionFromPrevious',
      name: i18n.translate('xpack.digitalExperience.funnels.table.conversion', {
        defaultMessage: 'Step conversion',
      }),
      align: 'right',
      render: (share: number, step: FunnelStepStats) =>
        step === steps[0] ? '–' : formatPercent(share),
    },
    {
      name: i18n.translate('xpack.digitalExperience.funnels.table.dropOff', {
        defaultMessage: 'Drop-off',
      }),
      align: 'right',
      render: ({ dropOff, conversionFromPrevious }: FunnelStepStats) =>
        dropOff === 0 && conversionFromPrevious === 1
          ? '–'
          : `${formatNumber(dropOff)} • ${formatPercent(1 - conversionFromPrevious)}`,
    },
    {
      field: 'medianMsFromPrevious',
      name: i18n.translate('xpack.digitalExperience.funnels.table.medianTime', {
        defaultMessage: 'Median time from the previous step',
      }),
      align: 'right',
      render: (milliseconds: number | null) =>
        milliseconds === null ? '–' : formatSessionDuration(milliseconds),
    },
    {
      name: i18n.translate('xpack.digitalExperience.funnels.table.dropped', {
        defaultMessage: 'Sessions that dropped',
      }),
      align: 'right',
      render: (step: FunnelStepStats) =>
        step.droppedSessionIds.length > 0 ? (
          <DroppedSessions step={step} sessionHref={sessionHref} />
        ) : null,
    },
  ];

  return (
    <EuiBasicTable<FunnelStepStats>
      tableCaption={i18n.translate('xpack.digitalExperience.funnels.table.caption', {
        defaultMessage: 'Funnel steps',
      })}
      items={steps}
      columns={columns}
      loading={isLoading}
      data-test-subj="digitalExperienceFunnelTable"
    />
  );
}
