/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiCheckbox,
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
  EuiText,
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

export const failureCopy = ({ reason, message }: BindFailure): string => {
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
    case 'channel_taken':
      return i18n.translate('xpack.nightshift.settings.apps.bindChannelTaken', {
        defaultMessage:
          'This channel is already connected to another project. Contact the owner of the connected project to disconnect it.',
      });
    case 'channel_not_joinable':
      return i18n.translate('xpack.nightshift.settings.apps.bindNotJoinable', {
        defaultMessage:
          '@Elastic can’t join this channel automatically, for example because it is private, archived or restricted. Invite @Elastic to the channel in Slack, uncheck automatic joining, then try again.',
      });
    case 'join_permission_required':
      return i18n.translate('xpack.nightshift.settings.apps.bindJoinPermissionRequired', {
        defaultMessage:
          'Automatic joining isn’t permitted for this workspace. Invite @Elastic to the channel in Slack, uncheck automatic joining, then try again.',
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

// Click telemetry collects `aria-label`, and EUI names each chip's remove button after its label,
// so the buttons are named by position instead.
const ChipsWithoutChannelInLabels = ({
  labels,
  children,
}: {
  labels: readonly string[];
  children: React.ReactNode;
}) => (
  <EuiI18nConsumer>
    {(context) => (
      <EuiContext
        i18n={{
          ...context,
          mapping: {
            ...context.mapping,
            'euiComboBoxPill.removeSelection': ({ children: label }: { children?: unknown }) =>
              i18n.translate('xpack.nightshift.settings.apps.slackChannelRemoveChip', {
                defaultMessage: 'Remove channel {position} from selection',
                values: { position: labels.indexOf(String(label)) + 1 },
              }),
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
  const [autojoinChecked, setAutojoinChecked] = useState(false);
  const {
    channels,
    canAutojoin,
    isPreviousList,
    isLoading: isLoadingChannels,
    isFetching: isFetchingChannels,
    isError: isChannelsError,
    isTruncated,
    refetch: refetchChannels,
  } = useAvailableChannels({ autojoin: autojoinChecked });
  const isAutojoin = autojoinChecked && canAutojoin;
  const { bindings } = useAllRelayAppBindings();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchValue, setSearchValue] = useState('');
  const [hasMatchingOptions, setHasMatchingOptions] = useState(true);
  const [failures, setFailures] = useState<ChannelBindFailure[]>([]);
  // EuiComboBox keeps its list open after a created option, where it covers the dialog's buttons.
  // It has no open/close prop, so suggestions stay off until the user types in, focuses or clicks
  // the field.
  const [isListHidden, setIsListHidden] = useState(false);
  // Channels a partial Connect bound, trusted only while `bindings` is still the list from before
  // it: a failed refetch keeps that list, and any successful one replaces it with server truth.
  const [justConnected, setJustConnected] = useState<{
    ids: readonly string[];
    staleBindings: typeof bindings;
  }>();
  const titleId = useGeneratedHtmlId();
  const autojoinId = useGeneratedHtmlId();

  const connectedIds = useMemo(
    () =>
      new Set([
        ...bindings.map(({ channel }) => channel),
        ...(justConnected?.staleBindings === bindings ? justConnected.ids : []),
      ]),
    [bindings, justConnected]
  );
  const channelOptions = useMemo<ChannelOption[]>(
    () =>
      channels
        // The previous list stays on screen while the new one loads; hide join-only rows when opted out.
        .filter(({ requiresJoin }) => !requiresJoin || isAutojoin)
        .map(({ channel, displayName, requiresJoin }) => ({
          label: `#${displayName}`,
          value: channel,
          ...(requiresJoin && {
            append: (
              <EuiBadge color="hollow">
                {i18n.translate('xpack.nightshift.settings.apps.slackChannelWillJoin', {
                  defaultMessage: 'Will join',
                })}
              </EuiBadge>
            ),
          }),
        })),
    [channels, isAutojoin]
  );
  // Opted in, every channel is sent with autojoin except one the list shows @Elastic is already
  // in. A pasted ID the list lacks (it may be cut short) might be public, so it is tried too.
  const needsJoin = (channelId: string): boolean =>
    isAutojoin &&
    !channels.some(({ channel, requiresJoin }) => channel === channelId && !requiresJoin);
  const isListedJoin = (channelId: string): boolean =>
    channels.some(({ channel, requiresJoin }) => channel === channelId && requiresJoin === true);
  // The list isn't refetched after a partial Connect, so drop what just connected.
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
  const joinCount = toBind.filter(({ value }) => needsJoin(value)).length;
  const unlistedCount = toBind.filter(
    ({ value }) => needsJoin(value) && !isListedJoin(value)
  ).length;
  // Join flags come from the autojoin list, so wait for it before sending.
  const isAwaitingList = autojoinChecked && isPreviousList;
  const isListSettled = !isLoadingChannels && !isChannelsError;
  const canBind = !isLoading && !isInvalid && toBind.length > 0 && !isAwaitingList;

  const onAutojoinChange = (checked: boolean) => {
    setAutojoinChecked(checked);
    if (checked) return;
    const joinOnlyIds = channels.flatMap(({ channel, requiresJoin }) =>
      requiresJoin ? [channel] : []
    );
    setSelectedIds((ids) => ids.filter((id) => !joinOnlyIds.includes(id)));
    setFailures((current) => current.filter(({ channelId }) => !joinOnlyIds.includes(channelId)));
  };

  const onCreateOption = (input: string): boolean => {
    const channelId = parseSlackChannelInput(input);
    if (channelId === undefined || connectedIds.has(channelId)) return false;
    setSelectedIds((ids) => (ids.includes(channelId) ? ids : [...ids, channelId]));
    setIsListHidden(true);
    return true;
  };

  const onBind = () => {
    if (!canBind) return;
    bindAll(
      toBind.map(({ value, label }) => ({
        channelId: value,
        label,
        ...(needsJoin(value) && { autojoin: true }),
      }))
    )
      .then((failed) => {
        if (failed.length === 0) return onConnected();
        const failedIds = failed.map(({ channelId }) => channelId);
        setJustConnected((previous) => ({
          staleBindings: bindings,
          ids: [
            ...(previous?.staleBindings === bindings ? previous.ids : []),
            ...toBind.flatMap(({ value }) => (failedIds.includes(value) ? [] : [value])),
          ],
        }));
        setSelectedIds(failedIds);
        setFailures(failed);
      })
      .catch(() => undefined);
  };

  // Events also bubble up from the chips' and the clear button's buttons, and through the portal
  // from the list, where a click on "Connect channel ID" must leave the list hidden.
  const showListFromField = ({ target, currentTarget }: React.SyntheticEvent<HTMLElement>) => {
    if (target instanceof Element && currentTarget.contains(target) && !target.closest('button')) {
      setIsListHidden(false);
    }
  };

  // A close mid-bind would hide which channels failed.
  const onCloseUnlessBinding = () => {
    if (!isLoading) onClose();
  };

  const autojoinSummary =
    joinCount === 0
      ? undefined
      : unlistedCount > 0
        ? i18n.translate('xpack.nightshift.settings.apps.slackAutojoinConditionalSummary', {
            defaultMessage:
              '@Elastic will try to join {connectCount, plural, one {this channel if it’s public} other {public channels in this selection of # channels}}. {unlistedCount, plural, one {# channel isn’t} other {# channels aren’t}} in the list and may be private.',
            values: { connectCount: toBind.length, unlistedCount },
          })
        : i18n.translate('xpack.nightshift.settings.apps.slackAutojoinSummary', {
            defaultMessage:
              '@Elastic will join {joinCount, plural, one {# channel} other {# channels}} and connect {connectCount, plural, one {# channel} other {# channels}}.',
            values: { joinCount, connectCount: toBind.length },
          });
  const helpText = isChannelsError
    ? i18n.translate('xpack.nightshift.settings.apps.slackChannelsLoadFailedHelp', {
        defaultMessage:
          'Couldn’t load the channel list. Paste a channel ID or a link copied from Slack. @Elastic posts the ID when you invite it.',
      })
    : isTruncated
      ? i18n.translate('xpack.nightshift.settings.apps.slackChannelsTruncatedHelp', {
          defaultMessage:
            'Not seeing your channel? Paste its channel ID or a link copied from Slack. @Elastic posts the ID when you invite it.',
        })
      : isAutojoin
        ? i18n.translate('xpack.nightshift.settings.apps.slackChannelsAutojoinInputHelp', {
            defaultMessage:
              'Search public channels, or paste a channel ID or a link copied from Slack. @Elastic joins public channels it isn’t in yet.',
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
      initialFocus={`[id="${titleId}"]`}
      css={modalStyles}
      data-test-subj="streamsSlackAppConnectChannelModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId} tabIndex={-1}>
          {i18n.translate('xpack.nightshift.settings.apps.slackConnectChannelsTitle', {
            defaultMessage: 'Connect channels',
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiCheckbox
          id={autojoinId}
          label={i18n.translate('xpack.nightshift.settings.apps.slackAutojoinLabel', {
            defaultMessage: 'Automatically join public channels',
          })}
          checked={autojoinChecked}
          disabled={(!canAutojoin && !autojoinChecked) || isLoading}
          onChange={({ target }) => onAutojoinChange(target.checked)}
          data-test-subj="streamsSlackAppAutojoinCheckbox"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_SLACK_AUTOJOIN,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          })}
        />
        {isAutojoin && (
          <EuiText size="xs" color="subdued" data-test-subj="streamsSlackAppAutojoinPrivateHelp">
            {i18n.translate('xpack.nightshift.settings.apps.slackAutojoinPrivateHelp', {
              defaultMessage:
                'Private channels require an invitation. Invite @Elastic to the channel in Slack and uncheck this option to connect it.',
            })}
          </EuiText>
        )}
        {isListSettled && !canAutojoin && (
          <EuiText size="xs" color="subdued" data-test-subj="streamsSlackAppAutojoinUnavailable">
            {i18n.translate('xpack.nightshift.settings.apps.slackAutojoinUnavailable', {
              defaultMessage:
                'Automatic joining isn’t permitted for this workspace. Invite @Elastic to each channel in Slack instead.',
            })}
          </EuiText>
        )}
        <EuiSpacer size="m" />
        <ChipsWithoutChannelInLabels labels={selected.map(({ label }) => label)}>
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
              isClearable
              isLoading={isLoadingChannels}
              isInvalid={isInvalid}
              isDisabled={isLoading}
              options={options}
              selectedOptions={selected}
              // The error already refuses an already connected ID, so EUI's "doesn't match" row would repeat it.
              noSuggestions={isListHidden || isTypedConnected}
              onChange={(next) => {
                const ids = next.flatMap(({ value }) => (value === undefined ? [] : [value]));
                const isAdding = ids.some((id) => !selectedIds.includes(id));
                setSelectedIds(ids);
                // A new choice starts a new attempt; removing a chip keeps the others' reasons.
                setFailures((current) =>
                  isAdding ? [] : current.filter(({ channelId }) => ids.includes(channelId))
                );
                setIsListHidden(false);
              }}
              onSearchChange={(value, hasMatches) => {
                setSearchValue(value);
                setHasMatchingOptions(hasMatches ?? true);
                if (value) {
                  setIsListHidden(false);
                  setFailures([]);
                }
              }}
              onFocus={showListFromField}
              onClick={showListFromField}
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
        <EuiSpacer size="s" />
        {autojoinSummary && (
          <EuiText size="xs" color="subdued" data-test-subj="streamsSlackAppAutojoinSummary">
            {autojoinSummary}
          </EuiText>
        )}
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
          {joinCount > 0
            ? i18n.translate('xpack.nightshift.settings.apps.slackJoinAndConnectConfirmCount', {
                defaultMessage: 'Join and connect ({count})',
                values: { count: toBind.length },
              })
            : toBind.length > 0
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
