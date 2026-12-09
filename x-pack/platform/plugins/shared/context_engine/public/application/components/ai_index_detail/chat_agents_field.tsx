/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiComboBoxOptionOption } from '@elastic/eui';
import {
  EuiButton,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiSpacer,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import React from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../common/telemetry';
import type { ChatAgents, ChatAgentsDisabledReason } from '../../hooks/use_chat_agents';

const fieldLabel = i18n.translate('xpack.contextEngine.chatAgents.fieldLabel', {
  defaultMessage: 'Agents',
});

const placeholder = i18n.translate('xpack.contextEngine.chatAgents.placeholder', {
  defaultMessage: 'Select agents',
});

const saveLabel = i18n.translate('xpack.contextEngine.chatAgents.save', {
  defaultMessage: 'Save',
});

const loadErrorText = i18n.translate('xpack.contextEngine.chatAgents.loadChatAgentsError', {
  defaultMessage: 'Unable to load Chat agents.',
});

const noEditableAgentsText = i18n.translate('xpack.contextEngine.chatAgents.noEditableAgents', {
  defaultMessage: 'You have no agents you can edit.',
});

const disabledTexts: Record<ChatAgentsDisabledReason, { title: string; text: string }> = {
  memoryOff: {
    title: i18n.translate('xpack.contextEngine.chatAgents.memoryOffTitle', {
      defaultMessage: 'Memory is off',
    }),
    text: i18n.translate('xpack.contextEngine.chatAgents.memoryOffText', {
      defaultMessage:
        'Agents use this index in chat only when Context Engine memory is on. Turn it on in Advanced Settings.',
    }),
  },
  experimentalFeaturesOff: {
    title: i18n.translate('xpack.contextEngine.chatAgents.chatExperimentalFeaturesOffTitle', {
      defaultMessage: 'Chat experimental features are off',
    }),
    text: i18n.translate('xpack.contextEngine.chatAgents.chatExperimentalFeaturesOffText', {
      defaultMessage:
        'Agents use this index only when Chat experimental features are on. Turn on "Elastic Agent Builder: Experimental Features" in Advanced Settings.',
    }),
  },
};

const getLockedAgentsText = (names: string[]): string =>
  i18n.translate('xpack.contextEngine.chatAgents.lockedAgents', {
    defaultMessage: "Also used by agents you can't edit: {names}",
    values: { names: names.join(', ') },
  });

interface ChatAgentsFieldProps {
  chatAgents: ChatAgents;
  /** False in the setup wizard, where the footer button saves. */
  showSaveButton: boolean;
  /** EBT element of the place that shows the field. */
  ebtElement: string;
}

/** Picks the Agent Builder agents that use this AI index in chat. */
export const ChatAgentsField = ({
  chatAgents,
  showSaveButton,
  ebtElement,
}: ChatAgentsFieldProps) => {
  const {
    disabledReason,
    options,
    selectedIds,
    setSelectedIds,
    lockedAgentNames,
    hasChanges,
    isLoading,
    isSaving,
    error,
    save,
  } = chatAgents;
  const isDisabled = disabledReason !== undefined || isSaving;
  const hasNoEditableAgents = !isLoading && !error && options.length === 0;

  const comboOptions: Array<EuiComboBoxOptionOption<string>> = options.map(({ id, name }) => ({
    key: id,
    label: name,
    value: id,
    'data-test-subj': `contextChatAgentOption-${id}`,
  }));
  // In list order, so the chips don't change places after a save.
  const selectedIdSet = new Set(selectedIds);
  const selectedOptions = comboOptions.filter(({ value }) => value && selectedIdSet.has(value));

  const helpLines = [
    ...(hasNoEditableAgents ? [noEditableAgentsText] : []),
    ...(lockedAgentNames.length > 0 ? [getLockedAgentsText(lockedAgentNames)] : []),
  ];

  const disabledText = disabledReason && disabledTexts[disabledReason];

  return (
    <div data-test-subj="contextChatAgentsField">
      {disabledText && (
        <>
          <KbnWarningCallout
            size="s"
            title={disabledText.title}
            text={<p>{disabledText.text}</p>}
            data-test-subj="contextChatAgentsDisabledCallout"
          />
          <EuiSpacer size="m" />
        </>
      )}
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
        <EuiFlexItem>
          <EuiFormRow
            label={fieldLabel}
            fullWidth
            helpText={
              helpLines.length > 0
                ? helpLines.map((line) => <div key={line}>{line}</div>)
                : undefined
            }
            isInvalid={Boolean(error)}
            error={error ? loadErrorText : undefined}
          >
            <EuiComboBox
              fullWidth
              aria-label={fieldLabel}
              placeholder={placeholder}
              options={comboOptions}
              selectedOptions={selectedOptions}
              onChange={(selected) =>
                setSelectedIds(selected.flatMap(({ value }) => (value ? [value] : [])))
              }
              isLoading={isLoading}
              isDisabled={isDisabled || hasNoEditableAgents}
              isInvalid={Boolean(error)}
              data-test-subj="contextChatAgentsComboBox"
            />
          </EuiFormRow>
        </EuiFlexItem>
        {showSaveButton && (
          // Lines the button up with the field under its label.
          <EuiFlexItem grow={false}>
            <EuiFormRow hasEmptyLabelSpace>
              <EuiButton
                fill
                onClick={save}
                isDisabled={!hasChanges || disabledReason !== undefined}
                isLoading={isSaving}
                data-test-subj="contextChatAgentsSave"
                {...getEbtProps({
                  element: ebtElement,
                  action: CONTEXT_ENGINE_UI_EBT.action.onboarding.SAVE_CHAT_AGENTS,
                })}
              >
                {saveLabel}
              </EuiButton>
            </EuiFormRow>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </div>
  );
};
