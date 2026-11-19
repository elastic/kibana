/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonEmpty, EuiFlexGroup, EuiFlexItem, EuiText, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import moment from 'moment';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { EventSentence } from './event_sentence';
import { ParticipantList } from './participant_list';
import { getEventParticipants, type ListedActivityEvent } from './to_activity_items';

const EventTimestamp = ({ value }: { value: string }) => {
  const time = moment(value).locale(i18n.getLocale());

  return (
    <>
      {i18n.translate('xpack.agentBuilder.activityLog.timestamp', {
        defaultMessage: '{date} at {time}',
        values: { date: time.format('MMM DD, YYYY'), time: time.format('HH:mm') },
      })}
    </>
  );
};

interface ActivityLogRowProps {
  event: ListedActivityEvent;
  actorLabel: string;
  templateName?: string;
  attachmentName?: string;
  appName?: string;
  /** Restores the app location this event recorded. */
  onOpen?: () => void;
  profiles: Map<string, UserProfileWithAvatar>;
}

const openLabel = i18n.translate('xpack.agentBuilder.activityLog.openLocation', {
  defaultMessage: 'Open',
});

export const ActivityLogRow: React.FC<ActivityLogRowProps> = ({
  event,
  actorLabel,
  templateName,
  attachmentName,
  appName,
  onOpen,
  profiles,
}) => {
  const { euiTheme } = useEuiTheme();
  const participants = getEventParticipants(event);

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="xs"
      responsive={false}
      css={css`
        padding-block-start: calc(
          (${euiTheme.size.xl} - ${euiTheme.size.base} - ${euiTheme.size.xs}) / 2
        );
      `}
    >
      <EuiFlexItem grow={false}>
        <EuiText
          size="s"
          css={css`
            color: ${euiTheme.colors.textSubdued};
          `}
        >
          <EventSentence
            event={event}
            actor={actorLabel}
            {...{ templateName, attachmentName, appName }}
          />
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiText
              size="xs"
              css={css`
                color: ${euiTheme.colors.textDisabled};
              `}
            >
              <EventTimestamp value={event.created_at} />
            </EuiText>
          </EuiFlexItem>
          {onOpen && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                flush="left"
                iconType="external"
                onClick={onOpen}
                data-test-subj="agentBuilderActivityLogOpenLocation"
              >
                {openLabel}
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlexItem>
      {participants.length > 0 && (
        <EuiFlexItem
          grow={false}
          css={css`
            margin-block-start: ${euiTheme.size.m};
          `}
        >
          <ParticipantList participants={participants} profiles={profiles} />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
