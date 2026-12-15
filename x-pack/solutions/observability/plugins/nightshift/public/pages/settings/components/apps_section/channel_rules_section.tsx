/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  type EuiBasicTableColumn,
  EuiButton,
  EuiButtonIcon,
  EuiCode,
  EuiSpacer,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { SLACK_CHANNEL_RULES_MAX, type SlackChannelRule } from '@kbn/elastic-apps-common';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../../common/ebt_constants';
import {
  useChannelRules,
  useSaveChannelRules,
} from '../../../../data/relay_apps/use_channel_rules';
import { ConfirmModal } from '../../../../components/ui/confirm_modal';
import { SettingsSection } from '../settings_section';
import { ChannelRuleModal } from './channel_rule_modal';

const editLabel = i18n.translate('xpack.nightshift.settings.apps.channelRulesEdit', {
  defaultMessage: 'Edit rule',
});

const removeLabel = i18n.translate('xpack.nightshift.settings.apps.channelRulesRemove', {
  defaultMessage: 'Remove rule',
});

interface ChannelRulesSectionProps {
  canEdit: boolean;
}

/** Index of the rule being edited, `'new'` for an added one. */
type RuleDialog = number | 'new';

export function ChannelRulesSection({ canEdit }: ChannelRulesSectionProps) {
  const { rules, revision, canAutojoin, isUnsupported, isLoading, isError, refetch } =
    useChannelRules();
  const { save, isLoading: isSaving } = useSaveChannelRules();
  const [editing, setEditing] = useState<RuleDialog>();
  const [removing, setRemoving] = useState<number>();
  const [isStale, setIsStale] = useState(false);

  if (isLoading || isUnsupported) {
    return null;
  }

  // Closes the dialog on success or on a stale revision, which reloaded the rules. A failure keeps
  // it open so the admin can retry.
  const persist = async (next: SlackChannelRule[]): Promise<void> => {
    const result = await save({ rules: next, revision });
    setIsStale(result === 'stale');
    if (result !== 'failed') {
      setEditing(undefined);
      setRemoving(undefined);
    }
  };

  const onSaveRule = (rule: SlackChannelRule): Promise<void> =>
    persist(
      typeof editing === 'number'
        ? rules.map((existing, index) => (index === editing ? rule : existing))
        : [...rules, rule]
    );

  const columns: Array<EuiBasicTableColumn<SlackChannelRule>> = [
    {
      field: 'pattern',
      name: i18n.translate('xpack.nightshift.settings.apps.channelRulesPattern', {
        defaultMessage: 'Channel name',
      }),
      render: (pattern: string) => <EuiCode transparentBackground>{pattern}</EuiCode>,
    },
    {
      field: 'autojoin',
      name: i18n.translate('xpack.nightshift.settings.apps.channelRulesAutojoin', {
        defaultMessage: 'Automatically join',
      }),
      render: (autojoin: boolean) =>
        autojoin ? (
          <EuiBadge color="hollow">
            {i18n.translate('xpack.nightshift.settings.apps.channelRulesAutojoinOn', {
              defaultMessage: 'On',
            })}
          </EuiBadge>
        ) : (
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.nightshift.settings.apps.channelRulesAutojoinOff', {
              defaultMessage: 'Off',
            })}
          </EuiText>
        ),
    },
    {
      name: i18n.translate('xpack.nightshift.settings.apps.channelRulesActions', {
        defaultMessage: 'Actions',
      }),
      align: 'right',
      width: '100px',
      render: (rule: SlackChannelRule) => {
        const index = rules.indexOf(rule);
        return (
          <>
            <EuiToolTip content={editLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="pencil"
                color="text"
                isDisabled={!canEdit || isSaving}
                onClick={() => setEditing(index)}
                aria-label={editLabel}
                data-test-subj="nightshiftSlackChannelRuleEditButton"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.OPEN_EDIT_SLACK_CHANNEL_RULE,
                  element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
                })}
              />
            </EuiToolTip>
            <EuiToolTip content={removeLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="trash"
                color="danger"
                isDisabled={!canEdit || isSaving}
                onClick={() => setRemoving(index)}
                aria-label={removeLabel}
                data-test-subj="nightshiftSlackChannelRuleRemoveButton"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.OPEN_REMOVE_SLACK_CHANNEL_RULE,
                  element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
                })}
              />
            </EuiToolTip>
          </>
        );
      },
    },
  ];

  const editingRule = typeof editing === 'number' ? rules[editing] : undefined;

  return (
    <>
      <EuiSpacer />
      <SettingsSection
        title={i18n.translate('xpack.nightshift.settings.apps.channelRulesTitle', {
          defaultMessage: 'Channel rules',
        })}
        description={i18n.translate('xpack.nightshift.settings.apps.channelRulesDescription', {
          defaultMessage: 'Up to {max} rules.',
          values: { max: SLACK_CHANNEL_RULES_MAX },
        })}
        headerAction={
          <EuiButton
            size="s"
            iconType="plus"
            isDisabled={!canEdit || isSaving || isError || rules.length >= SLACK_CHANNEL_RULES_MAX}
            onClick={() => setEditing('new')}
            data-test-subj="nightshiftSlackChannelRulesAddButton"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.OPEN_ADD_SLACK_CHANNEL_RULE,
              element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
            })}
          >
            {i18n.translate('xpack.nightshift.settings.apps.channelRulesAdd', {
              defaultMessage: 'Add rule',
            })}
          </EuiButton>
        }
        data-test-subj="nightshiftSlackChannelRulesSection"
      >
        <KbnInfoCallout
          size="s"
          title={i18n.translate('xpack.nightshift.settings.apps.channelRulesExplainTitle', {
            defaultMessage: 'A match makes this project selectable for the whole channel',
          })}
          text={i18n.translate('xpack.nightshift.settings.apps.channelRulesExplainText', {
            defaultMessage:
              'When a new or renamed public channel’s name starts with a rule’s prefix, any member of that channel can select this project for the whole channel. Rules aren’t exclusive: other projects can match the same channel. Joining a channel doesn’t connect it. Rules apply to new and renamed public channels only, so channels that already exist aren’t matched.',
          })}
          data-test-subj="nightshiftSlackChannelRulesExplanation"
        />
        <EuiSpacer size="m" />
        {isStale && (
          <>
            <KbnWarningCallout
              size="s"
              title={i18n.translate('xpack.nightshift.settings.apps.channelRulesStaleTitle', {
                defaultMessage: 'Channel rules changed elsewhere',
              })}
              text={i18n.translate('xpack.nightshift.settings.apps.channelRulesStaleText', {
                defaultMessage:
                  'Someone else saved the rules first, so your change wasn’t applied. The list below is up to date. Review it and try again.',
              })}
              data-test-subj="nightshiftSlackChannelRulesStale"
            />
            <EuiSpacer size="m" />
          </>
        )}
        {isError ? (
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={i18n.translate('xpack.nightshift.settings.apps.channelRulesLoadError', {
              defaultMessage: 'Failed to load the Slack channel rules',
            })}
            actionProps={{
              primary: {
                children: i18n.translate('xpack.nightshift.settings.apps.channelRulesRetry', {
                  defaultMessage: 'Try again',
                }),
                iconType: 'refresh',
                onClick: refetch,
                'data-test-subj': 'nightshiftSlackChannelRulesRetryButton',
              },
            }}
            data-test-subj="nightshiftSlackChannelRulesError"
          />
        ) : (
          <EuiBasicTable
            css={{ width: '100%' }}
            items={rules}
            columns={columns}
            tableLayout="auto"
            tableCaption={i18n.translate('xpack.nightshift.settings.apps.channelRulesCaption', {
              defaultMessage: 'Slack channel rules for this project',
            })}
            noItemsMessage={i18n.translate('xpack.nightshift.settings.apps.channelRulesEmpty', {
              defaultMessage: 'No channel rules yet.',
            })}
            data-test-subj="nightshiftSlackChannelRulesTable"
          />
        )}
      </SettingsSection>
      {editing !== undefined && (
        <ChannelRuleModal
          rule={editingRule}
          otherPatterns={rules.flatMap(({ pattern }) =>
            pattern === editingRule?.pattern ? [] : [pattern]
          )}
          canAutojoin={canAutojoin}
          isLoading={isSaving}
          onSave={(rule) => void onSaveRule(rule)}
          onClose={() => setEditing(undefined)}
        />
      )}
      {removing !== undefined && rules[removing] && (
        <ConfirmModal
          title={i18n.translate('xpack.nightshift.settings.apps.channelRulesRemoveTitle', {
            defaultMessage: 'Remove this channel rule?',
          })}
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => void persist(rules.filter((_, index) => index !== removing))}
          cancelButtonText={i18n.translate(
            'xpack.nightshift.settings.apps.channelRulesRemoveCancel',
            {
              defaultMessage: 'Cancel',
            }
          )}
          confirmButtonText={removeLabel}
          confirmEbt={{
            action: NIGHTSHIFT_EBT_ACTIONS.REMOVE_SLACK_CHANNEL_RULE,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          }}
          cancelEbt={{
            action: NIGHTSHIFT_EBT_ACTIONS.CANCEL_REMOVE_SLACK_CHANNEL_RULE,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          }}
          buttonColor="danger"
          isLoading={isSaving}
          data-test-subj="nightshiftSlackChannelRuleRemoveModal"
        >
          <EuiText size="s">
            {i18n.translate('xpack.nightshift.settings.apps.channelRulesRemoveBody', {
              defaultMessage:
                'New and renamed channels stop matching this rule. Channels already connected to this project stay connected.',
            })}
          </EuiText>
        </ConfirmModal>
      )}
    </>
  );
}
