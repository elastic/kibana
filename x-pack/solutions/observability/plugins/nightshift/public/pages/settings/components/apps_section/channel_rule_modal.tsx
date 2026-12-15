/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCheckbox,
  EuiFieldText,
  EuiForm,
  EuiFormRow,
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
import {
  SLACK_CHANNEL_RULE_PREFIX_MAX_LENGTH,
  isValidChannelRulePrefix,
  normalizeChannelRulePrefix,
  toChannelRulePattern,
  toChannelRulePrefix,
  type SlackChannelRule,
} from '@kbn/elastic-apps-common';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../../common/ebt_constants';

interface ChannelRuleModalProps {
  rule?: SlackChannelRule;
  otherPatterns: readonly string[];
  canAutojoin: boolean;
  isLoading: boolean;
  onSave: (rule: SlackChannelRule) => void;
  onClose: () => void;
}

export function ChannelRuleModal({
  rule,
  otherPatterns,
  canAutojoin,
  isLoading,
  onSave,
  onClose,
}: ChannelRuleModalProps) {
  const [input, setInput] = useState(rule ? toChannelRulePrefix(rule.pattern) : '');
  const [autojoin, setAutojoin] = useState(rule?.autojoin ?? false);
  const titleId = useGeneratedHtmlId();
  const autojoinId = useGeneratedHtmlId();

  const prefix = normalizeChannelRulePrefix(input);
  const pattern = toChannelRulePattern(prefix);
  const isEmpty = input.trim() === '';
  const isDuplicate = otherPatterns.includes(pattern);
  const isInvalid = !isEmpty && (!isValidChannelRulePrefix(prefix) || isDuplicate);
  const canSave = !isEmpty && !isInvalid && !isLoading;

  const error = isDuplicate
    ? i18n.translate('xpack.nightshift.settings.apps.channelRulePrefixDuplicate', {
        defaultMessage: 'A rule with this prefix already exists.',
      })
    : i18n.translate('xpack.nightshift.settings.apps.channelRulePrefixInvalid', {
        defaultMessage:
          'Use 1 to {max} lowercase letters, numbers, hyphens or underscores. A rule can’t be only *.',
        values: { max: SLACK_CHANNEL_RULE_PREFIX_MAX_LENGTH },
      });

  const submit = () => {
    if (canSave) onSave({ pattern, autojoin });
  };

  return (
    <EuiModal
      onClose={() => !isLoading && onClose()}
      aria-labelledby={titleId}
      initialFocus={`[id="${titleId}"]`}
      data-test-subj="nightshiftSlackChannelRuleModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId} tabIndex={-1}>
          {rule
            ? i18n.translate('xpack.nightshift.settings.apps.editChannelRuleTitle', {
                defaultMessage: 'Edit channel rule',
              })
            : i18n.translate('xpack.nightshift.settings.apps.addChannelRuleTitle', {
                defaultMessage: 'Add channel rule',
              })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiForm
          component="form"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <EuiFormRow
            fullWidth
            label={i18n.translate('xpack.nightshift.settings.apps.channelRulePrefixLabel', {
              defaultMessage: 'Channel name starts with',
            })}
            helpText={i18n.translate('xpack.nightshift.settings.apps.channelRulePrefixHelp', {
              defaultMessage:
                'For example, “inc-” matches channels named inc-2026-checkout. The * is added for you.',
            })}
            isInvalid={isInvalid}
            error={error}
          >
            <EuiFieldText
              fullWidth
              autoFocus
              append="*"
              value={input}
              isInvalid={isInvalid}
              disabled={isLoading}
              onChange={({ target }) => setInput(target.value)}
              aria-label={i18n.translate('xpack.nightshift.settings.apps.channelRulePrefixAria', {
                defaultMessage: 'Channel name prefix',
              })}
              data-test-subj="nightshiftSlackChannelRulePrefixInput"
            />
          </EuiFormRow>
          <EuiSpacer size="m" />
          <EuiCheckbox
            id={autojoinId}
            label={i18n.translate('xpack.nightshift.settings.apps.channelRuleAutojoinLabel', {
              defaultMessage: 'Automatically join matching public channels',
            })}
            checked={autojoin}
            disabled={(!canAutojoin && !autojoin) || isLoading}
            onChange={({ target }) => setAutojoin(target.checked)}
            data-test-subj="nightshiftSlackChannelRuleAutojoinCheckbox"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_SLACK_CHANNEL_RULE_AUTOJOIN,
              element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
            })}
          />
          <EuiText
            size="xs"
            color="subdued"
            data-test-subj="nightshiftSlackChannelRuleAutojoinHelp"
          >
            {canAutojoin
              ? i18n.translate('xpack.nightshift.settings.apps.channelRuleAutojoinHelp', {
                  defaultMessage:
                    '@Elastic joins new or renamed public channels that match. Joining doesn’t connect the channel, and private channels need an invitation.',
                })
              : i18n.translate('xpack.nightshift.settings.apps.channelRuleAutojoinUnavailable', {
                  defaultMessage:
                    'Automatic joining isn’t permitted for this workspace. Invite @Elastic to matching channels in Slack instead.',
                })}
          </EuiText>
        </EuiForm>
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty
          onClick={onClose}
          isDisabled={isLoading}
          data-test-subj="nightshiftSlackChannelRuleCancelButton"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CANCEL_SLACK_CHANNEL_RULE,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          })}
        >
          {i18n.translate('xpack.nightshift.settings.apps.channelRuleCancel', {
            defaultMessage: 'Cancel',
          })}
        </EuiButtonEmpty>
        <EuiButton
          fill
          isDisabled={!canSave}
          isLoading={isLoading}
          onClick={submit}
          data-test-subj="nightshiftSlackChannelRuleSaveButton"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.SAVE_SLACK_CHANNEL_RULE,
            element: NIGHTSHIFT_EBT_ELEMENTS.SETTINGS,
          })}
        >
          {i18n.translate('xpack.nightshift.settings.apps.channelRuleSave', {
            defaultMessage: 'Save rule',
          })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
}
