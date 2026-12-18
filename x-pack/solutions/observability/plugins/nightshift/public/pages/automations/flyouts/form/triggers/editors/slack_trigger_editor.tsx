/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTextArea,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  formatChannelValue,
  useAllRelayAppBindings,
  type UseAllRelayAppBindings,
} from '../../../../../../data/relay_apps/use_relay_app_bindings';
import { actionLabels } from '../../actions/automation_actions_section';
import type { SlackTriggerFormValues, TriggerFormValues } from '../../automation_form_values';
import { SlackChannelComboBox } from '../../slack_channel_combo_box';
import { findUnconnectedChannels } from '../../../../utils/unconnected_slack_channels';
import { ListPill } from '../pills/list_pill';
import { PillPopover } from '../pills/pill_popover';
import { Sentence, SentenceIcon } from '../pills/sentence';
import { triggerLabels, slackTriggerLeads } from '../translations';

const getNoNoticeMessage = (channels: string) =>
  i18n.translate('xpack.nightshift.automations.flyout.slackTriggerNoNotice', {
    defaultMessage: 'The Elastic bot is not in {channels}, so no notice will be posted there.',
    values: { channels },
  });

const ChannelPill = ({
  channels,
  connected,
  onChange,
  readOnly,
}: {
  channels: string[];
  connected: UseAllRelayAppBindings;
  onChange: (channels: string[]) => void;
  readOnly: boolean;
}) => {
  const label =
    channels.map((value) => formatChannelValue(value, connected.bindings)).join(', ') ||
    triggerLabels.selectChannels;

  const isInvalid = findUnconnectedChannels(channels, connected).length > 0;

  if (readOnly) {
    return (
      <EuiBadge
        color={isInvalid ? 'danger' : 'default'}
        iconType={isInvalid ? 'warning' : undefined}
        data-test-subj="automationSlackTriggerChannels"
      >
        {label}
      </EuiBadge>
    );
  }
  return (
    <PillPopover
      ariaLabel={triggerLabels.selectChannels}
      label={label}
      isInvalid={isInvalid}
      testSubject="automationSlackTriggerChannels"
    >
      {() => (
        <EuiPanel paddingSize="s" hasShadow={false} color="transparent" css={{ width: 300 }}>
          <SlackChannelComboBox
            autoFocus
            warnUnconnected
            values={channels}
            onChange={onChange}
            ariaLabel={triggerLabels.selectChannels}
            placeholder={actionLabels.searchChannels}
            testSubject="automationSlackTriggerChannelsInput"
          />
        </EuiPanel>
      )}
    </PillPopover>
  );
};

export const SlackTriggerEditor = ({
  trigger,
  onChange,
  readOnly = false,
}: {
  trigger: SlackTriggerFormValues;
  onChange: (trigger: TriggerFormValues) => void;
  readOnly?: boolean;
}) => {
  const connected = useAllRelayAppBindings();
  const unconnected = findUnconnectedChannels(trigger.channels, connected);
  const messageHelpId = useGeneratedHtmlId({ prefix: 'automationSlackTriggerMessageHelp' });
  return (
    <>
      <Sentence>
        <SentenceIcon type="logoSlack" />
        <EuiText size="s">
          <strong>{slackTriggerLeads[trigger.kind]}</strong>
        </EuiText>
        <EuiText size="s">{triggerLabels.slackIn}</EuiText>
        <ChannelPill
          channels={trigger.channels}
          connected={connected}
          onChange={(channels) => onChange({ ...trigger, channels })}
          readOnly={readOnly}
        />
        {readOnly ? (
          <EuiBadge>{trigger.messageFilter || triggerLabels.anyMessage}</EuiBadge>
        ) : (
          <PillPopover
            ariaLabel={triggerLabels.anyMessage}
            label={trigger.messageFilter.trim() || triggerLabels.anyMessage}
            testSubject="automationSlackTriggerMessage"
          >
            {(close) => (
              <EuiPanel paddingSize="s" hasShadow={false} color="transparent" css={{ width: 340 }}>
                <EuiTextArea
                  compressed
                  fullWidth
                  rows={2}
                  resize="none"
                  autoFocus
                  aria-label={triggerLabels.anyMessage}
                  placeholder={triggerLabels.messageContains}
                  aria-describedby={messageHelpId}
                  value={trigger.messageFilter}
                  onChange={(event) =>
                    onChange({
                      ...trigger,
                      messageFilter: event.target.value.replace(/[\r\n]/g, ''),
                    })
                  }
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    close();
                  }}
                  data-test-subj="automationSlackTriggerMessageInput"
                />
                <EuiSpacer size="xs" />
                <EuiText
                  id={messageHelpId}
                  size="xs"
                  color="subdued"
                  data-test-subj="automationSlackTriggerMessageHelp"
                >
                  {triggerLabels.messageContainsHelp}
                </EuiText>
              </EuiPanel>
            )}
          </PillPopover>
        )}
        <EuiText size="s">{triggerLabels.from}</EuiText>
        <ListPill
          ariaLabel={triggerLabels.anyone}
          emptyLabel={triggerLabels.anyone}
          placeholder={actionLabels.searchPeople}
          values={trigger.users}
          onChange={(users) => onChange({ ...trigger, users })}
          testSubject="automationSlackTriggerUsers"
          readOnly={readOnly}
        />
        <EuiText size="s">{triggerLabels.via}</EuiText>
        <ListPill
          ariaLabel={triggerLabels.anyApp}
          emptyLabel={triggerLabels.anyApp}
          placeholder={triggerLabels.searchApps}
          help={triggerLabels.searchAppsHelp}
          values={trigger.bots}
          onChange={(bots) => onChange({ ...trigger, bots })}
          testSubject="automationSlackTriggerBots"
          readOnly={readOnly}
        />
      </Sentence>
      {!readOnly && unconnected.length > 0 && (
        <>
          <EuiSpacer size="xs" />
          <EuiText size="xs" color="warning" data-test-subj="automationSlackTriggerNoNotice">
            <EuiIcon type="warning" aria-hidden={true} />{' '}
            {getNoNoticeMessage(
              unconnected.map((value) => formatChannelValue(value, connected.bindings)).join(', ')
            )}
          </EuiText>
        </>
      )}
    </>
  );
};
