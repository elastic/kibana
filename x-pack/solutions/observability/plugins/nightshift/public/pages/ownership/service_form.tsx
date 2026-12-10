/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiSpacer,
  EuiSuperSelect,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { SERVICE_KINDS, type ServiceKind } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import {
  useOwnershipServices,
  useOwnershipTeams,
  type ServiceWrite,
} from '../../data/ownership/use_ownership_api';
import { useCopyInstructions } from '../../chat/use_copy_instructions';
import { AgentActionMenu } from '../../components/ui/agent_action_menu';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';
import { askAddService } from './ask_missing';
import { KIND_LABELS } from './service_flyout';
import { TeamComboBox } from './team_combo_box';
import { FIELD_LABELS } from './to_confirm';

const NAME_LABEL = i18n.translate('xpack.nightshift.serviceForm.name', { defaultMessage: 'Name' });
const TELEMETRY_LABEL = i18n.translate('xpack.nightshift.serviceForm.telemetry', {
  defaultMessage: 'Telemetry names',
});

/**
 * Add a service by hand: a name, and optionally its owner team, kind and telemetry names. Like
 * the team form, what a person adds is accepted at once and records who added it.
 */
export const ServiceFormFlyout = ({
  initialName,
  onSave,
  onClose,
}: {
  /** The name to start with (from a "Create service" in a dropdown). */
  initialName?: string;
  onSave: (body: ServiceWrite & { name: string }) => Promise<unknown>;
  onClose: () => void;
}) => {
  const titleId = useGeneratedHtmlId();
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const { data: teams } = useOwnershipTeams();
  const { data: list } = useOwnershipServices();
  const [name, setName] = useState(initialName ?? '');
  const [team, setTeam] = useState<string>();
  const [kind, setKind] = useState<ServiceKind>();
  const [names, setNames] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const known = [
    ...new Set((list?.services ?? []).flatMap((entry) => entry.telemetry_names ?? [])),
  ].sort();
  const trimmed = name.trim();
  const exists = (list?.services ?? []).some(
    (entry) => entry.name.toLowerCase() === trimmed.toLowerCase()
  );

  return (
    <EuiFlyout
      onClose={onClose}
      size="m"
      ownFocus
      session="never"
      aria-labelledby={titleId}
      data-test-subj="nightshiftServiceForm"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>
            {i18n.translate('xpack.nightshift.serviceForm.title', {
              defaultMessage: 'Add service',
            })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <>
          <AgentActionMenu
            onTalk={
              ask
                ? () => {
                    onClose();
                    ask(askAddService(trimmed || undefined));
                  }
                : undefined
            }
            onCopy={() => copy(askAddService(trimmed || undefined), 'owners')}
            button={(toggle) => (
              <EuiButton
                size="s"
                iconType="sparkles"
                color="text"
                onClick={toggle}
                data-test-subj="nightshiftServiceFormHelp"
              >
                {i18n.translate('xpack.nightshift.nightshiftServiceFormHelp', {
                  defaultMessage: 'Help me add',
                })}
              </EuiButton>
            )}
          />
          <EuiSpacer size="m" />
        </>
        <EuiForm component="form">
          <EuiFormRow
            label={NAME_LABEL}
            helpText={i18n.translate('xpack.nightshift.serviceForm.nameHelp', {
              defaultMessage: 'What people call the service.',
            })}
            isInvalid={exists}
            error={i18n.translate('xpack.nightshift.serviceForm.exists', {
              defaultMessage: 'A service with this name exists already.',
            })}
            fullWidth
          >
            <EuiFieldText
              fullWidth
              compressed
              isInvalid={exists}
              placeholder={i18n.translate('xpack.nightshift.serviceForm.namePlaceholder', {
                defaultMessage: 'payments-api',
              })}
              value={name}
              onChange={(event) => setName(event.target.value)}
              data-test-subj="nightshiftServiceForm-name"
            />
          </EuiFormRow>
          <EuiFormRow
            label={FIELD_LABELS.owner}
            helpText={i18n.translate('xpack.nightshift.serviceForm.ownerHelp', {
              defaultMessage: 'Type to find a team. Confirmed teams come first.',
            })}
            fullWidth
          >
            <TeamComboBox
              teams={teams?.teams ?? []}
              value={team}
              onChange={setTeam}
              placeholder={FIELD_LABELS.owner}
              ariaLabel={FIELD_LABELS.owner}
              testSubject="nightshiftServiceForm-owner"
            />
          </EuiFormRow>
          <EuiFormRow label={FIELD_LABELS.kind} fullWidth>
            <EuiSuperSelect<ServiceKind>
              fullWidth
              compressed
              valueOfSelected={kind}
              options={SERVICE_KINDS.map((value) => ({
                value,
                inputDisplay: KIND_LABELS[value],
                'data-test-subj': `nightshiftServiceForm-kind-${value}`,
              }))}
              onChange={setKind}
              placeholder={FIELD_LABELS.kind}
              data-test-subj="nightshiftServiceForm-kind"
            />
          </EuiFormRow>
          <EuiFormRow
            label={TELEMETRY_LABEL}
            helpText={i18n.translate('xpack.nightshift.serviceForm.telemetryHelp', {
              defaultMessage:
                'The service.name values it has in your data. Type one and press Enter.',
            })}
            fullWidth
          >
            <EuiComboBox
              fullWidth
              compressed
              delimiter=","
              options={known.map((label) => ({ label }))}
              selectedOptions={names.map((label) => ({ label }))}
              onChange={(picked) => setNames(picked.map(({ label }) => label))}
              onCreateOption={(value) => {
                const label = value.trim();
                if (label && !names.includes(label)) {
                  setNames([...names, label]);
                }
              }}
              aria-label={TELEMETRY_LABEL}
              data-test-subj="nightshiftServiceForm-telemetry"
            />
          </EuiFormRow>
        </EuiForm>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              data-test-subj="nightshiftServiceFormFlyoutCancelButton"
              onClick={onClose}
            >
              {i18n.translate('xpack.nightshift.serviceForm.cancel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              isDisabled={trimmed.length === 0 || exists}
              isLoading={isSaving}
              data-test-subj="nightshiftServiceFormSave"
              onClick={async () => {
                setIsSaving(true);
                try {
                  await onSave({
                    name: trimmed,
                    ...(team ? { team } : {}),
                    ...(kind ? { kind } : {}),
                    ...(names.length > 0 ? { telemetry_names: names } : {}),
                  });
                  onClose();
                } catch {
                  // The write's own toast says what went wrong; the form stays open to retry.
                  setIsSaving(false);
                }
              }}
            >
              {i18n.translate('xpack.nightshift.serviceForm.save', { defaultMessage: 'Save' })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
