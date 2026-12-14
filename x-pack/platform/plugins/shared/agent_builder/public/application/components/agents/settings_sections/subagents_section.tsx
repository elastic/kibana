/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { EuiComboBox, EuiFormRow, EuiSpacer } from '@elastic/eui';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { i18n } from '@kbn/i18n';
import { SELF_AGENT_ID } from '@kbn/agent-builder-common';
import { useAgentBuilderAgents } from '../../../hooks/agents/use_agents';
import { labels } from '../../../utils/i18n';
import { SwitchRow } from './switch_row';
import type { AgentSettingsFormValues } from './types';

const { editDetails: sectionLabels } = labels.agentOverview;

const FIELD_NAME = 'configuration.subagent_ids';

interface SubagentsSectionProps {
  /**
   * Id of the agent being edited, excluded from the picker's real-id options (users pick `_self`
   * for self-fork; matches the save-time validation rule). Undefined while the agent is created.
   */
  agentId?: string;
  isDisabled?: boolean;
}

/**
 * Editor for `configuration.subagent_ids`. Two controls sharing the same
 * data (no separate persisted "enabled" boolean):
 *   - a master "Allow subagents" switch
 *   - a multi-select revealed by the switch, with a fixed `_self` row
 *
 * Interaction rules:
 *   - On load, the switch is derived from `subagent_ids.length > 0`.
 *   - Turning it on appends `_self` to the list (if empty) and reveals
 *     the picker with `_self` selected.
 *   - Turning it off clears the list and hides the picker — this is
 *     the ONLY way to hide the picker during editing.
 *   - Deselecting every entry in the picker (including `_self`) leaves
 *     the picker visible; only an explicit switch-off collapses the section.
 */
export const SubagentsSection: React.FC<SubagentsSectionProps> = ({
  agentId,
  isDisabled = false,
}) => {
  const { agents } = useAgentBuilderAgents();
  const { control, formState } = useFormContext<AgentSettingsFormValues>();
  const subagentIdsError = formState.errors.configuration?.subagent_ids;

  // Watch the field rather than reading it once: the full-page form populates its values with
  // `reset()` after the agent loads, after this component has mounted.
  const watchedValue = useWatch({ control, name: 'configuration.subagent_ids' }) ?? [];
  const hasValues = watchedValue.length > 0;

  // Transient UI state initialised from data. During editing only the switch hides the picker,
  // so emptying the picker keeps it open for another entry.
  const [enabled, setEnabled] = useState<boolean>(hasValues);
  useEffect(() => {
    if (hasValues) setEnabled(true);
  }, [hasValues]);

  const options = useMemo(() => {
    const selfOption = {
      value: SELF_AGENT_ID,
      label: i18n.translate('xpack.agentBuilder.subagents.selfOption.label', {
        defaultMessage: 'This agent (self-fork)',
      }),
    };
    const others = (agents ?? [])
      .filter((a) => a.id !== agentId)
      .map((a) => ({ value: a.id, label: `${a.name} (${a.id})` }));
    return [selfOption, ...others];
  }, [agents, agentId]);

  return (
    <div data-test-subj="subagentsSection">
      <Controller
        name={FIELD_NAME}
        control={control}
        render={({ field: { value, onChange } }) => {
          const currentValue = value ?? [];
          return (
            <>
              <SwitchRow
                title={sectionLabels.allowSubagentsTitle}
                description={sectionLabels.allowSubagentsDescription}
                checked={enabled}
                disabled={isDisabled}
                onChange={(e) => {
                  const nowEnabled = e.target.checked;
                  setEnabled(nowEnabled);
                  if (nowEnabled) {
                    if (currentValue.length === 0) {
                      onChange([SELF_AGENT_ID]);
                    }
                  } else {
                    onChange([]);
                  }
                }}
                data-test-subj="subagentsEnableSwitch"
              />
              {enabled && (
                <>
                  <EuiSpacer size="m" />
                  <EuiFormRow
                    label={i18n.translate('xpack.agentBuilder.subagents.pickerLabel', {
                      defaultMessage: 'Delegable subagents',
                    })}
                    helpText={i18n.translate('xpack.agentBuilder.subagents.pickerHelpText', {
                      defaultMessage:
                        "Pick the agents this one can spawn. Use 'This agent (self-fork)' to let it delegate to a copy of itself.",
                    })}
                    isInvalid={!!subagentIdsError}
                    error={subagentIdsError?.message}
                    fullWidth
                  >
                    <EuiComboBox
                      isInvalid={!!subagentIdsError}
                      isClearable
                      isDisabled={isDisabled}
                      options={options}
                      selectedOptions={currentValue.map(
                        (id) =>
                          options.find((o) => o.value === id) ?? {
                            value: id,
                            label: id,
                          }
                      )}
                      onChange={(next) => onChange(next.map((o) => o.value as string))}
                      data-test-subj="subagentsPicker"
                    />
                  </EuiFormRow>
                </>
              )}
            </>
          );
        }}
      />
    </div>
  );
};
