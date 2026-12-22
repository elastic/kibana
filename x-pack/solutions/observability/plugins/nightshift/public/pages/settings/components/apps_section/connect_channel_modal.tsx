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
    case 'channel_taken':
      return i18n.translate('xpack.nightshift.settings.apps.bindChannelTaken', {
        defaultMessage:
          'This channel is already connected to another project. Contact the owner of the connected project to disconnect it.',
      });
    case 'channel_not_joinable':
      return i18n.translate('xpack.nightshift.settings.apps.bindNotJoinable', {
        defaultMessage:
          '@Elastic can only join active public channels in your workspace. Invite it to this channel in Slack, then try again. If the channel is private, the workspace also needs private channel access. To allow it, disconnect the workspace and connect it again. A Slack admin may need to approve it, and you will need to reconnect your channels.',
      });
    case 'join_permission_required':
      return i18n.translate('xpack.nightshift.settings.apps.bindJoinPermissionRequired', {
        defaultMessage:
          '@Elastic isn’t allowed to join channels in this Slack workspace. Invite it to this channel in Slack, then try again.',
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
const pastedChannelOption = (channelId: string, isPrivate: boolean): ChannelOption => ({
  label: channelId,
  value: channelId,
  ...(isPrivate && {
    prepend: <EuiIcon type="lock" size="s" aria-label={privateChannelLabels.name} />,
  }),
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
 * Binds Slack channels to this project. Picks from the public channels no project has connected,
 * including ones @Elastic joins on Connect when the workspace allows it; a channel ID or link copied
 * from Slack is still accepted, for private channels and for a list that is unavailable or cut short.
 */
export function ConnectChannelModal({ onClose, onConnected }: ConnectChannelModalProps) {
  const { bindAll, isLoading } = useBindChannels();
  const {
    channels,
    canAutojoin,
    isLoading: isLoadingChannels,
    isFetching: isFetchingChannels,
    isError: isChannelsError,
    isTruncated,
    refetch: refetchChannels,
  } = useAvailableChannels();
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
  const joinSummaryId = useGeneratedHtmlId({ prefix: 'joinSummary' });

  const connectedIds = useMemo(
    () =>
      new Set([
        ...bindings.map(({ channel }) => channel),
        ...(justConnected?.staleBindings === bindings ? justConnected.ids : []),
      ]),
    [bindings, justConnected]
  );
  const options = useMemo<ChannelOption[]>(
    () =>
      channels
        // The list isn't refetched after a partial Connect, so drop what just connected.
        .filter(({ channel }) => !connectedIds.has(channel))
        .sort((left, right) => Number(!!left.requiresJoin) - Number(!!right.requiresJoin))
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
    [channels, connectedIds]
  );

  const findListed = (channelId: string) => channels.find(({ channel }) => channel === channelId);
  // Only a complete list of the channels @Elastic is in suggests that an unlisted one is private.
  const isUnlistedPrivate = !canAutojoin && !isLoadingChannels && !isChannelsError && !isTruncated;
  // Chips are built from IDs on each render, so a pasted channel gets its name once Refresh lists it.
  const optionFor = (channelId: string): ChannelOption => {
    const listed = findListed(channelId);
    return listed
      ? { label: `#${listed.displayName}`, value: channelId }
      : pastedChannelOption(channelId, isUnlistedPrivate);
  };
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
  // The list may be cut short, so an unlisted ID might still be a public channel to join.
  const needsJoin = (channelId: string): boolean => {
    const listed = findListed(channelId);
    return canAutojoin && (listed === undefined || listed.requiresJoin === true);
  };
  const joinCount = toBind.filter(({ value }) => findListed(value)?.requiresJoin).length;
  const unlistedCount = canAutojoin ? toBind.filter(({ value }) => !findListed(value)).length : 0;
  const hasJoinSummary = joinCount > 0 || unlistedCount > 0;
  // Whether a channel needs joining comes from the list, so wait for it before sending.
  const canBind = !isLoading && !isInvalid && toBind.length > 0 && !isLoadingChannels;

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

  const getHelpText = (): string | undefined => {
    if (isLoadingChannels) return undefined;
    if (isChannelsError) {
      return i18n.translate('xpack.nightshift.settings.apps.slackChannelsLoadFailedHelp', {
        defaultMessage:
          'Couldn’t load the channel list. Paste a channel ID or a link copied from Slack. @Elastic posts the ID when you invite it.',
      });
    }
    if (canAutojoin) {
      return isTruncated
        ? i18n.translate('xpack.nightshift.settings.apps.slackChannelsTruncatedJoinHelp', {
            defaultMessage:
              'Not seeing your channel? Paste its channel ID or a link copied from Slack. If it’s private, invite @Elastic in Slack first.',
          })
        : i18n.translate('xpack.nightshift.settings.apps.slackChannelsJoinHelp', {
            defaultMessage:
              'Pick a public channel and @Elastic joins it when you connect. For a private channel, invite @Elastic in Slack first, then paste its ID.',
          });
    }
    return isTruncated
      ? i18n.translate('xpack.nightshift.settings.apps.slackChannelsTruncatedHelp', {
          defaultMessage:
            'Not seeing your channel? Paste its channel ID or a link copied from Slack. @Elastic posts the ID when you invite it.',
        })
      : i18n.translate('xpack.nightshift.settings.apps.slackChannelsInviteHelp', {
          defaultMessage:
            'Invite @Elastic to a channel in Slack, then pick it here. For a private channel, paste the ID @Elastic posts when you invite it.',
        });
  };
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
            helpText={isInvalid ? undefined : <span css={messageStyles}>{getHelpText()}</span>}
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
        {hasJoinSummary && (
          <>
            <EuiSpacer size="s" />
            <EuiText
              id={joinSummaryId}
              size="xs"
              color="subdued"
              data-test-subj="streamsSlackAppAutojoinSummary"
            >
              {joinCount > 0 && (
                <p>
                  {i18n.translate('xpack.nightshift.settings.apps.slackJoinSummary', {
                    defaultMessage:
                      '@Elastic will join {joinCount, plural, one {# channel} other {# channels}} from the list.',
                    values: { joinCount },
                  })}
                </p>
              )}
              {unlistedCount > 0 && (
                <p>
                  {i18n.translate('xpack.nightshift.settings.apps.slackUnlistedSummary', {
                    defaultMessage:
                      '{unlistedCount, plural, one {# channel isn’t in the list. @Elastic will join it if it’s public. If it’s private, invite @Elastic in Slack first.} other {# channels aren’t in the list. @Elastic will join the public ones. For private ones, invite @Elastic in Slack first.}}',
                    values: { unlistedCount },
                  })}
                </p>
              )}
            </EuiText>
          </>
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
          aria-describedby={hasJoinSummary ? joinSummaryId : undefined}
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
