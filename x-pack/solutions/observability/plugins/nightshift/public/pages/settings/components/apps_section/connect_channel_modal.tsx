/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiComboBox,
  type EuiComboBoxOptionOption,
  EuiContext,
  EuiFormRow,
  EuiI18nConsumer,
  EuiIcon,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { parseSlackChannelInput } from '@kbn/nightshift-investigations-plugin/common';
import {
  useAllRelayAppBindings,
  useAvailableChannels,
  useBindChannels,
  type BindFailure,
  type ChannelBindFailure,
} from '../../../../data/relay_apps/use_relay_app_bindings';
import { privateChannelLabels } from '../../../../components/ui/channel_label';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../../common/ebt_constants';

const failureCopy = ({ reason, message }: BindFailure): string => {
  switch (reason) {
    case 'not_a_member':
      return i18n.translate('xpack.nightshift.settings.apps.bindNotMember', {
        defaultMessage:
          'Invite @Elastic to the channel, then try again. If the channel is private, the workspace also needs private channel access. To allow it, disconnect the workspace and connect it again. A Slack admin may need to approve it, and you will need to reconnect your channels.',
      });
    case 'private_channel_access_required':
      return i18n.translate('xpack.nightshift.settings.apps.bindPrivateAccessRequired', {
        defaultMessage:
          'Private channels need private channel access, which applies to the whole Slack workspace and every Elastic deployment connected to it. To allow it, disconnect the workspace and connect it again. A Slack admin may need to approve it, and you will need to reconnect your channels.',
      });
    default:
      return message;
  }
};

const BindFailures = ({ failures }: { failures: ChannelBindFailure[] }) => {
  const reasons = [...new Set(failures.map(({ failure }) => failureCopy(failure)))];
  const title =
    reasons.length === 1
      ? reasons[0]
      : i18n.translate('xpack.nightshift.settings.apps.slackBindChannelsFailureTitle', {
          defaultMessage: '{count} channels couldn’t be connected',
          values: { count: failures.length },
        });
  return (
    <KbnDangerCallout
      announceOnMount
      size="s"
      title={title}
      data-test-subj="streamsSlackAppBindFailure"
    >
      {reasons.length > 1 && (
        <ul>
          {failures.map(({ channelId, label, failure }) => (
            <li key={channelId}>
              <strong>{label}</strong>: {failureCopy(failure)}
            </li>
          ))}
        </ul>
      )}
    </KbnDangerCallout>
  );
};

type ChannelOption = EuiComboBoxOptionOption<string> & { value: string };

// Only a channel ID is known for a pasted channel; its name is never looked up.
const pastedChannelOption = (channelId: string): ChannelOption => ({
  label: channelId,
  value: channelId,
  prepend: <EuiIcon type="lock" size="s" aria-label={privateChannelLabels.name} />,
});

// Click telemetry collects `aria-label`, and EUI names each chip's remove button after its label.
const ChipsWithoutChannelInLabels = ({ children }: { children: React.ReactNode }) => (
  <EuiI18nConsumer>
    {(context) => (
      <EuiContext
        i18n={{
          ...context,
          mapping: {
            ...context.mapping,
            'euiComboBoxPill.removeSelection': i18n.translate(
              'xpack.nightshift.settings.apps.slackChannelRemoveChip',
              { defaultMessage: 'Remove channel from selection' }
            ),
          },
        }}
      >
        {children}
      </EuiContext>
    )}
  </EuiI18nConsumer>
);

// EuiModal sizes to its content, and the help text and the error wrap differently. A fixed
// width and one two-line slot for either message keep the dialog still while typing.
const modalStyles = { width: 768 };
const messageStyles = { display: 'block', minHeight: '2lh' };

interface ConnectChannelModalProps {
  onClose: () => void;
  onConnected: () => void;
}

/**
 * Binds Slack channels to this project. Picks from the public channels @Elastic is in that no
 * project has connected; a channel ID or link copied from Slack is still accepted, for private
 * channels and for a list that is unavailable or cut short.
 */
export function ConnectChannelModal({ onClose, onConnected }: ConnectChannelModalProps) {
  const { bindAll, isLoading } = useBindChannels();
  const {
    channels,
    isLoading: isLoadingChannels,
    isFetching: isFetchingChannels,
    isTruncated,
    refetch: refetchChannels,
  } = useAvailableChannels();
  const { bindings } = useAllRelayAppBindings();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchValue, setSearchValue] = useState('');
  const [hasMatchingOptions, setHasMatchingOptions] = useState(true);
  const [failures, setFailures] = useState<ChannelBindFailure[]>([]);
  // EuiComboBox keeps its list open after a created option, where it covers the dialog's buttons.
  // It has no open/close prop, so suggestions stay off until the user types or focuses the field.
  const [isListHidden, setIsListHidden] = useState(false);
  const titleId = useGeneratedHtmlId();

  const connectedIds = useMemo(() => new Set(bindings.map(({ channel }) => channel)), [bindings]);
  // The available list isn't refetched after a partial Connect, so drop what just connected.
  const channelOptions = useMemo<ChannelOption[]>(
    () =>
      channels.map(({ channel, displayName }) => ({ label: `#${displayName}`, value: channel })),
    [channels]
  );
  const options = useMemo(
    () => channelOptions.filter(({ value }) => !connectedIds.has(value)),
    [channelOptions, connectedIds]
  );

  // Chips are built from IDs on each render, so a pasted channel gets its name once Refresh lists it.
  const optionFor = (channelId: string): ChannelOption =>
    channelOptions.find(({ value }) => value === channelId) ?? pastedChannelOption(channelId);
  const selected = selectedIds.map(optionFor);

  // Text still in the field counts as a pending choice, so Connect works without pressing Enter.
  const isSearching = searchValue.trim().length > 0;
  const typedChannelId = isSearching ? parseSlackChannelInput(searchValue) : undefined;
  const isTypedConnected = typedChannelId !== undefined && connectedIds.has(typedChannelId);
  const canCreate = typedChannelId !== undefined && !isTypedConnected;
  // Filtering the list by name is not an error: only text that matches no channel and is no ID is.
  const hasUnparsableInput = isSearching && typedChannelId === undefined && !hasMatchingOptions;
  const isInvalid = isTypedConnected || hasUnparsableInput;

  const toBind =
    !canCreate || selectedIds.includes(typedChannelId)
      ? selected
      : [...selected, optionFor(typedChannelId)];
  const canBind = !isLoading && !isInvalid && toBind.length > 0;

  const onCreateOption = (input: string): boolean => {
    const channelId = parseSlackChannelInput(input);
    if (channelId === undefined || connectedIds.has(channelId)) return false;
    setSelectedIds((ids) => (ids.includes(channelId) ? ids : [...ids, channelId]));
    setFailures([]);
    setIsListHidden(true);
    return true;
  };

  const onBind = () => {
    if (!canBind) return;
    bindAll(toBind.map(({ value, label }) => ({ channelId: value, label })))
      .then((failed) => {
        if (failed.length === 0) return onConnected();
        setSelectedIds(failed.map(({ channelId }) => channelId));
        setFailures(failed);
      })
      .catch(() => undefined);
  };

  // A close mid-bind would hide which channels failed.
  const onCloseUnlessBinding = () => {
    if (!isLoading) onClose();
  };

  const helpText = isTruncated
    ? i18n.translate('xpack.nightshift.settings.apps.slackChannelsTruncatedHelp', {
        defaultMessage:
          'Not seeing your channel? Paste its channel ID or a link copied from Slack. @Elastic posts the ID when you invite it.',
      })
    : i18n.translate('xpack.nightshift.settings.apps.slackChannelsInputHelp', {
        defaultMessage:
          'Search public channels @Elastic was invited to, or paste a channel ID to connect a private one. @Elastic posts the ID when you invite it.',
      });
  const inputError = isTypedConnected
    ? i18n.translate('xpack.nightshift.settings.apps.slackChannelAlreadyConnected', {
        defaultMessage: 'This channel is already connected to this project.',
      })
    : i18n.translate('xpack.nightshift.settings.apps.slackChannelInputInvalid', {
        defaultMessage:
          'Enter a channel ID such as C0123456789, or a link copied from the channel in Slack.',
      });

  return (
    <EuiModal
      onClose={onCloseUnlessBinding}
      aria-labelledby={titleId}
      css={modalStyles}
      data-test-subj="streamsSlackAppConnectChannelModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>
          {i18n.translate('xpack.nightshift.settings.apps.slackConnectChannelsTitle', {
            defaultMessage: 'Connect channels',
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <ChipsWithoutChannelInLabels>
          <EuiFormRow
            fullWidth
            label={i18n.translate('xpack.nightshift.settings.apps.slackChannelsLabel', {
              defaultMessage: 'Channels',
            })}
            labelAppend={
              <EuiButtonEmpty
                size="xs"
                iconType="refresh"
                isLoading={isFetchingChannels}
                isDisabled={isLoading}
                onClick={refetchChannels}
                data-test-subj="streamsSlackAppRefreshAvailableChannels"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.REFRESH_SLACK_CHANNELS,
                  element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
                })}
              >
                {i18n.translate('xpack.nightshift.settings.apps.slackRefreshAvailableChannels', {
                  defaultMessage: 'Refresh',
                })}
              </EuiButtonEmpty>
            }
            isInvalid={isInvalid}
            error={<span css={messageStyles}>{inputError}</span>}
            helpText={isInvalid ? undefined : <span css={messageStyles}>{helpText}</span>}
            data-test-subj="streamsSlackAppChannelInputHelp"
          >
            <EuiComboBox<string>
              fullWidth
              autoFocus
              isClearable
              isLoading={isLoadingChannels}
              isInvalid={isInvalid}
              isDisabled={isLoading}
              options={options}
              selectedOptions={selected}
              noSuggestions={isListHidden}
              onChange={(next) => {
                setSelectedIds(next.flatMap(({ value }) => (value === undefined ? [] : [value])));
                setFailures([]);
                setIsListHidden(false);
              }}
              onSearchChange={(value, hasMatches) => {
                setSearchValue(value);
                setHasMatchingOptions(hasMatches ?? true);
                if (value) setIsListHidden(false);
              }}
              // onFocus also bubbles up from the chips' and the clear button's buttons.
              onFocus={({ target }) => {
                if (target instanceof HTMLInputElement) setIsListHidden(false);
              }}
              onCreateOption={canCreate ? onCreateOption : undefined}
              customOptionText={i18n.translate(
                'xpack.nightshift.settings.apps.slackChannelCustomOptionById',
                {
                  defaultMessage: 'Connect channel ID {channelId}',
                  values: { channelId: typedChannelId ?? '' },
                }
              )}
              placeholder={i18n.translate(
                'xpack.nightshift.settings.apps.slackChannelsPlaceholder',
                {
                  defaultMessage: 'Search channels or paste a channel ID',
                }
              )}
              aria-label={i18n.translate('xpack.nightshift.settings.apps.slackChannelIdAriaLabel', {
                defaultMessage: 'Slack channel',
              })}
              data-test-subj="streamsSlackAppChannelIdInput"
            />
          </EuiFormRow>
        </ChipsWithoutChannelInLabels>
        {failures.length > 0 && (
          <>
            <EuiSpacer size="m" />
            <BindFailures failures={failures} />
          </>
        )}
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty
          onClick={onClose}
          isDisabled={isLoading}
          data-test-subj="streamsSlackAppConnectChannelCancel"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CANCEL_CONNECT_SLACK_CHANNELS,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          })}
        >
          {i18n.translate('xpack.nightshift.settings.apps.slackConnectChannelCancel', {
            defaultMessage: 'Cancel',
          })}
        </EuiButtonEmpty>
        <EuiButton
          fill
          isDisabled={!canBind}
          isLoading={isLoading}
          onClick={onBind}
          data-test-subj="streamsSlackAppBindChannelButton"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CONNECT_SLACK_CHANNEL,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          })}
        >
          {toBind.length > 0
            ? i18n.translate('xpack.nightshift.settings.apps.slackConnectChannelsConfirmCount', {
                defaultMessage: 'Connect ({count})',
                values: { count: toBind.length },
              })
            : i18n.translate('xpack.nightshift.settings.apps.slackConnectChannelConfirm', {
                defaultMessage: 'Connect',
              })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
}
