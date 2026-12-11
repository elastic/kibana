/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiButtonEmpty, EuiLink, EuiPopover, EuiText } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { FunnelStepStats } from '../../../common/funnel';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, FUNNEL_EBT_ELEMENTS } from '../../ebt_constants';

/** The sessions that stopped before a step, each with a link to its replay. */
export function DroppedSessions({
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
