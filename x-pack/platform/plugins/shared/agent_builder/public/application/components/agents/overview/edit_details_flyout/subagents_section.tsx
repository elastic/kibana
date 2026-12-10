/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { EuiComboBox, EuiFormRow, EuiSpacer } from '@elastic/eui';
import { Controller, useFormContext } from 'react-hook-form';
import { i18n } from '@kbn/i18n';
import { SELF_AGENT_ID } from '@kbn/agent-builder-common';
import { useAgentBuilderAgents } from '../../../../hooks/agents/use_agents';
import { labels } from '../../../../utils/i18n';
import { SwitchRow } from './switch_row';

const { editDetails: flyoutLabels } = labels.agentOverview;

/**
 * Values written into `configuration.subagent_ids`. Kept as a plain string
 * array to match the persisted shape — the sentinel `_self` participates
 * like any other id.
 */
export type SubagentIdsValue = string[];

interface SubagentsSectionProps<
  TFieldValues extends { configuration: { subagent_ids: SubagentIdsValue } },
> {
  /**
   * Path of the field on the form's default values, as understood by
   * react-hook-form. Defaults to `configuration.subagent_ids`.
   */
  fieldName?: string;
  /**
   * Id of the agent being edited. Used to exclude the agent from the
   * picker's real-id options (users pick `_self` for self-fork; matches the
   * save-time validation rule). Omit on the create form.
   */
  agentId?: string;
  __phantom?: TFieldValues; // preserves the generic without exposing it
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
export const SubagentsSection: React.FC<SubagentsSectionProps<any>> = ({
  fieldName = 'configuration.subagent_ids',
  agentId,
}) => {
  const { agents } = useAgentBuilderAgents();

  const { control, getValues, formState } = useFormContext();
  const subagentIdsError = (formState.errors as Record<string, any>)?.configuration?.subagent_ids;

  // The initial switch state is derived from persisted data; during
  // editing it is a proper UI state so emptying the picker does NOT
  // hide the control.
  const initialValue = (getValues(fieldName) as string[] | undefined) ?? [];
  const [enabled, setEnabled] = useState<boolean>(initialValue.length > 0);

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
        name={fieldName}
        control={control}
        render={({ field: { value, onChange } }) => {
          const currentValue = (value as string[] | undefined) ?? [];
          return (
            <>
              <SwitchRow
                title={flyoutLabels.allowSubagentsTitle}
                description={flyoutLabels.allowSubagentsDescription}
                checked={enabled}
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
                    error={subagentIdsError?.message as string | undefined}
                    fullWidth
                  >
                    <EuiComboBox
                      isInvalid={!!subagentIdsError}
                      isClearable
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
