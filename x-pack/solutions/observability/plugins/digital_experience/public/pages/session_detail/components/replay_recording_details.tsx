/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIconTip, EuiSelect, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { SessionReplayTab, SessionReplayTrigger } from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import type { Formatters } from '../../../hooks/use_formatters';

/** Wide enough for the longest option: a tab's number, its start and its page loads. */
const TAB_PICKER_MIN_WIDTH_PX = 520;

const TAB_PICKER_LABEL = i18n.translate('xpack.digitalExperience.sessionDetail.replayTabLabel', {
  defaultMessage: 'Browser tab',
});

const TRIGGER_LABELS: Record<SessionReplayTrigger, { label: string; tip: string }> = {
  sampled: {
    label: i18n.translate('xpack.digitalExperience.sessionDetail.replayTriggerSampledLabel', {
      defaultMessage: 'Recorded from the start',
    }),
    tip: i18n.translate('xpack.digitalExperience.sessionDetail.replayTriggerSampledTip', {
      defaultMessage: 'The session was picked for recording when it began.',
    }),
  },
  error: {
    label: i18n.translate('xpack.digitalExperience.sessionDetail.replayTriggerErrorLabel', {
      defaultMessage: 'Recorded from an error',
    }),
    tip: i18n.translate('xpack.digitalExperience.sessionDetail.replayTriggerErrorTip', {
      defaultMessage:
        'An error started this recording. It begins shortly before the first error, so what led up to it is shown.',
    }),
  },
};

const tabOptionLabel = (tab: SessionReplayTab, index: number, formatters: Formatters): string =>
  i18n.translate('xpack.digitalExperience.sessionDetail.replayTabOption', {
    defaultMessage:
      'Tab {number} · {start} · {segments, plural, one {# page load} other {# page loads}}',
    values: {
      number: index + 1,
      start: formatters.formatDate(tab.startTimestamp),
      segments: tab.segments,
    },
  });

/**
 * How the recording was started, for the replay heading, with an info icon that explains it.
 * Renders nothing when that is unknown.
 */
export function ReplayTrigger({ trigger }: { trigger: SessionReplayTrigger | null }) {
  if (!trigger) {
    return null;
  }
  const { label, tip } = TRIGGER_LABELS[trigger];
  return (
    <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiText
          size="xs"
          color="subdued"
          data-test-subj="digitalExperienceSessionReplayTrigger"
          data-trigger={trigger}
        >
          {label}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiIconTip type="info" size="s" content={tip} aria-label={label} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

/**
 * What to know about the recording above the player: the browser tab it plays, with a choice when
 * the session recorded several, and the page loads that cannot be played.
 */
export function ReplayRecordingDetails({
  tabs,
  tabId,
  formatters,
  onTabChange,
}: {
  tabs: SessionReplayTab[];
  tabId: string | null;
  formatters: Formatters;
  onTabChange: (tabId: string) => void;
}) {
  const tab = tabs.find((candidate) => candidate.tabId === tabId);
  const unplayable = tab ? tab.segments - tab.playableSegments : 0;
  if (!tab || (tabs.length < 2 && unplayable === 0)) {
    return null;
  }

  return (
    <div data-test-subj="digitalExperienceSessionReplayDetails">
      {tabs.length > 1 && (
        <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false} wrap>
          <EuiFlexItem grow={false} css={{ minInlineSize: TAB_PICKER_MIN_WIDTH_PX }}>
            <EuiSelect
              compressed
              fullWidth
              prepend={TAB_PICKER_LABEL}
              aria-label={TAB_PICKER_LABEL}
              data-test-subj="digitalExperienceSessionReplayTabSelect"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_REPLAY_TAB,
                element: SESSIONS_EBT_ELEMENTS.REPLAY_TAB_SELECT,
              })}
              value={tab.tabId}
              options={tabs.map((option, index) => ({
                value: option.tabId,
                text: tabOptionLabel(option, index, formatters),
              }))}
              onChange={(event) => onTabChange(event.target.value)}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
      {unplayable > 0 && (
        <>
          {tabs.length > 1 && <EuiSpacer size="s" />}
          <KbnWarningCallout
            data-test-subj="digitalExperienceSessionReplayUnplayable"
            size="s"
            title={i18n.translate('xpack.digitalExperience.sessionDetail.replayUnplayableTitle', {
              defaultMessage:
                '{unplayable, plural, one {# page load} other {# page loads}} of {segments} in this tab cannot be played, as {unplayable, plural, one {its} other {their}} first snapshot is missing. It may be past its retention.',
              values: { unplayable, segments: tab.segments },
            })}
          />
        </>
      )}
      <EuiSpacer size="s" />
    </div>
  );
}
