/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiComboBox, EuiSpacer, EuiText } from '@elastic/eui';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { SlackChannelBinding } from '@kbn/elastic-apps-common';
import { parseSlackChannelInput } from '@kbn/nightshift-investigations-plugin/common';
import { PrivateChannelIcon } from '../../../../components/ui/channel_label';
import { findUnconnectedChannels } from '../../utils/unconnected_slack_channels';
import { ConnectSlackChannelButton } from '../../connections/connect_slack_channel_button';
import {
  formatChannelLabel,
  formatChannelValue,
  useAllRelayAppBindings,
} from '../../../../data/relay_apps/use_relay_app_bindings';

// Private channels are never suggested; a user can still enter one by ID or link.
const isSuggestedChannel = ({ visibility }: SlackChannelBinding): boolean =>
  visibility !== 'private';

const labels = {
  customOption: i18n.translate('xpack.nightshift.automations.flyout.slackChannelsCustomOption', {
    defaultMessage: 'Add {searchValue} by channel ID or link',
    values: { searchValue: '{searchValue}' },
  }),
  loadError: i18n.translate('xpack.nightshift.automations.flyout.slackChannelsLoadError', {
    defaultMessage: 'Unable to load connected Slack channels.',
  }),
  notConnected: (channels: string) =>
    i18n.translate('xpack.nightshift.automations.flyout.slackChannelsNotConnected', {
      defaultMessage: 'Not connected: {channels}. Messages there will not start this automation.',
      values: { channels },
    }),
  scope: i18n.translate('xpack.nightshift.automations.flyout.slackChannelsScopeHint', {
    defaultMessage:
      'Only connected channels where @Elastic is a member are listed. Invite @Elastic to a channel first, then connect it.',
  }),
  connectAnother: i18n.translate('xpack.nightshift.automations.flyout.slackConnectAnotherChannel', {
    defaultMessage: 'Connect another channel',
  }),
  truncated: (count: number) =>
    i18n.translate('xpack.nightshift.automations.flyout.slackChannelsTruncated', {
      defaultMessage: 'Showing the first {count} connected channels.',
      values: { count },
    }),
};

/**
 * Picks Slack channels connected to this deployment. Values are channel ids; a stored value that
 * is not a connected id (a legacy name, a since-unbound channel) stays selected as is.
 */
export const SlackChannelComboBox = ({
  values,
  onChange,
  ariaLabel,
  placeholder,
  testSubject,
  singleSelection = false,
  warnUnconnected = false,
  autoFocus = false,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  ariaLabel: string;
  placeholder: string;
  testSubject: string;
  singleSelection?: boolean;
  /** Flags selected values that are not connected channels, for matching that needs a channel id. */
  warnUnconnected?: boolean;
  autoFocus?: boolean;
}) => {
  const connected = useAllRelayAppBindings();
  const { bindings, isLoading, isError, isComplete } = connected;

  const options: Array<EuiComboBoxOptionOption<string>> = bindings
    .filter(isSuggestedChannel)
    .map((binding) => ({
      label: formatChannelLabel(binding),
      value: binding.channel,
    }));
  const privateIds = new Set(
    bindings.flatMap(({ channel, visibility }) =>
      channel != null && visibility === 'private' ? [channel] : []
    )
  );
  const selectedOptions: Array<EuiComboBoxOptionOption<string>> = values.map((value) =>
    privateIds.has(value)
      ? { label: value, value, prepend: <PrivateChannelIcon /> }
      : { label: formatChannelValue(value, bindings), value }
  );
  const onCreateOption = (input: string): boolean => {
    const channel = parseSlackChannelInput(input);
    if (channel === undefined) return false;
    onChange(
      singleSelection ? [channel] : [...values.filter((value) => value !== channel), channel]
    );
    return true;
  };
  const addConnected = (channelIds: string[]) => {
    if (channelIds.length === 0) return;
    onChange(singleSelection ? [channelIds[0]] : [...new Set([...values, ...channelIds])]);
  };
  const isEmpty = !isLoading && !isError && bindings.length === 0;
  const unconnected = warnUnconnected ? findUnconnectedChannels(values, connected) : [];
  const isTruncated = !isLoading && !isError && !isComplete;

  return (
    <>
      <EuiComboBox<string>
        compressed
        fullWidth
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        placeholder={placeholder}
        isLoading={isLoading}
        isInvalid={unconnected.length > 0}
        options={options}
        selectedOptions={selectedOptions}
        singleSelection={singleSelection ? { asPlainText: true } : false}
        onChange={(selected) => onChange(selected.map(({ label, value }) => value ?? label))}
        onCreateOption={onCreateOption}
        customOptionText={labels.customOption}
        data-test-subj={testSubject}
      />
      {!isEmpty && (
        <>
          <EuiSpacer size="xs" />
          <EuiText size="xs" color="subdued" data-test-subj={`${testSubject}Scope`}>
            {labels.scope}
          </EuiText>
          {!isLoading && !isError && (
            <div data-test-subj={`${testSubject}ConnectAnother`}>
              <ConnectSlackChannelButton
                size="xs"
                label={labels.connectAnother}
                onConnected={addConnected}
              />
            </div>
          )}
        </>
      )}
      {(isError || isEmpty || isTruncated || unconnected.length > 0) && (
        <>
          <EuiSpacer size="xs" />
          <EuiText
            size="xs"
            color={unconnected.length > 0 ? 'danger' : 'subdued'}
            data-test-subj={`${testSubject}Help`}
          >
            {isError && labels.loadError}
            {isTruncated && labels.truncated(bindings.length)}
            {isEmpty && (
              <FormattedMessage
                id="xpack.nightshift.automations.flyout.slackChannelsEmpty"
                defaultMessage="No Slack channels are connected."
              />
            )}
            {isEmpty && (
              <div data-test-subj={`${testSubject}ConnectEmpty`}>
                <ConnectSlackChannelButton size="xs" onConnected={addConnected} />
              </div>
            )}
            {unconnected.length > 0 &&
              labels.notConnected(
                unconnected.map((value) => formatChannelValue(value, bindings)).join(', ')
              )}
          </EuiText>
        </>
      )}
    </>
  );
};
