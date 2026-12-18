/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiButton, EuiSpacer } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { JsErrorReplay } from '../../../../common/types/errors';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, ERRORS_EBT_ELEMENTS } from '../../../ebt_constants';
import { SessionReplay } from '../../session_detail/components/session_replay';

const LEAD_IN_MS = 5000;

interface ErrorReplayProps {
  serviceName: string;
  sessionId: string;
  timestamp: string;
  replay: JsErrorReplay;
}

const ReplayToggle = ({ serviceName, sessionId, timestamp, replay }: ErrorReplayProps) => {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <EuiButton
        size="s"
        iconType={expanded ? 'chevronSingleUp' : 'play'}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        data-test-subj="digitalExperienceErrorReplayToggle"
        {...getEbtProps({
          action: expanded
            ? DIGITAL_EXPERIENCE_EBT_ACTIONS.HIDE_REPLAY
            : DIGITAL_EXPERIENCE_EBT_ACTIONS.PLAY_REPLAY,
          element: ERRORS_EBT_ELEMENTS.OCCURRENCE_REPLAY,
        })}
      >
        {expanded
          ? i18n.translate('xpack.digitalExperience.errors.hideReplay', {
              defaultMessage: 'Hide session replay',
            })
          : i18n.translate('xpack.digitalExperience.errors.showReplay', {
              defaultMessage: 'Show session replay',
            })}
      </EuiButton>
      {expanded && (
        <>
          <EuiSpacer size="s" />
          <SessionReplay
            serviceName={serviceName}
            sessionId={sessionId}
            cluster={replay.cluster}
            initialOffsetMs={Math.max(0, replay.offsetMs - LEAD_IN_MS)}
            markers={[
              {
                id: 'exception',
                kind: 'error',
                timestamp: Date.parse(timestamp),
                label: i18n.translate('xpack.digitalExperience.errors.replayMarker', {
                  defaultMessage: 'JavaScript error',
                }),
              },
            ]}
          />
        </>
      )}
    </>
  );
};

export const ErrorReplay = (props: ErrorReplayProps) => {
  const { serviceName, sessionId, timestamp, replay } = props;
  return (
    <ReplayToggle
      key={JSON.stringify([serviceName, sessionId, replay.cluster, timestamp])}
      {...props}
    />
  );
};
