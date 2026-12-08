/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { OwnershipTeam } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import type { TeamWrite } from '../../data/ownership/use_ownership_api';
import { LastSetLine } from './freshness';
import { FIELD_LABELS } from './to_confirm';

type FormField = 'name' | 'aliases' | 'slack_channel' | 'pagerduty' | 'email' | 'fallback_team';
const FIELDS: FormField[] = [
  'name',
  'aliases',
  'slack_channel',
  'pagerduty',
  'email',
  'fallback_team',
];

const LABELS: Record<FormField, string> = {
  name: i18n.translate('xpack.nightshift.ownershipPages.form.name', { defaultMessage: 'Name' }),
  aliases: i18n.translate('xpack.nightshift.ownershipPages.form.aliases', {
    defaultMessage: 'Aliases (comma separated)',
  }),
  slack_channel: FIELD_LABELS.slack_channel,
  pagerduty: FIELD_LABELS.pagerduty,
  email: FIELD_LABELS.email,
  fallback_team: FIELD_LABELS.fallback_team,
};

const valuesOf = (team?: OwnershipTeam): Record<FormField, string> => ({
  name: team?.name ?? '',
  aliases: (team?.aliases ?? []).join(', '),
  slack_channel: team?.slack_channel ?? '',
  pagerduty: team?.pagerduty ?? '',
  email: team?.email ?? '',
  fallback_team: team?.fallback_team ?? '',
});

/** Only what changed, so an edit records who set those fields and nothing else. */
export const changedFields = (
  before: Record<FormField, string>,
  after: Record<FormField, string>
): TeamWrite => {
  const body: TeamWrite = {};
  for (const field of FIELDS) {
    if (before[field].trim() === after[field].trim()) {
      continue;
    }
    if (field === 'aliases') {
      body.aliases = after.aliases
        .split(',')
        .map((alias) => alias.trim())
        .filter(Boolean);
    } else {
      body[field] = after[field].trim();
    }
  }
  return body;
};

/**
 * Add a team, or edit one. Each field shows who last set it above the input, and nothing else: an
 * edit over a value a script set is allowed, and recorded the same way.
 */
export const TeamFormFlyout = ({
  team,
  onSave,
  onClose,
}: {
  /** The team to edit; absent to add one. */
  team?: OwnershipTeam;
  onSave: (body: TeamWrite) => Promise<unknown>;
  onClose: () => void;
}) => {
  const titleId = useGeneratedHtmlId();
  const [initial] = useState(() => valuesOf(team));
  const [values, setValues] = useState(initial);
  const [isSaving, setIsSaving] = useState(false);
  const body = changedFields(initial, values);
  const canSave = values.name.trim().length > 0 && Object.keys(body).length > 0;

  return (
    <EuiFlyout
      onClose={onClose}
      size="s"
      ownFocus
      aria-labelledby={titleId}
      data-test-subj="nightshiftTeamForm"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>
            {team
              ? i18n.translate('xpack.nightshift.ownershipPages.form.editTitle', {
                  defaultMessage: 'Edit {team}',
                  values: { team: team.name },
                })
              : i18n.translate('xpack.nightshift.ownershipPages.form.addTitle', {
                  defaultMessage: 'Add team',
                })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiForm component="form">
          {FIELDS.map((field) => (
            <EuiFormRow key={field} label={LABELS[field]} fullWidth>
              <>
                <LastSetLine lastSet={team?.meta?.[field]?.last_set} />
                <EuiFieldText
                  fullWidth
                  compressed
                  value={values[field]}
                  onChange={(event) => setValues({ ...values, [field]: event.target.value })}
                  data-test-subj={`nightshiftTeamForm-${field}`}
                />
              </>
            </EuiFormRow>
          ))}
        </EuiForm>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty onClick={onClose}>
              {i18n.translate('xpack.nightshift.ownershipPages.form.cancel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              isDisabled={!canSave}
              isLoading={isSaving}
              data-test-subj="nightshiftTeamFormSave"
              onClick={async () => {
                setIsSaving(true);
                try {
                  await onSave(body);
                  onClose();
                } catch {
                  // The write's own toast says what went wrong; the form stays open to retry.
                  setIsSaving(false);
                }
              }}
            >
              {i18n.translate('xpack.nightshift.ownershipPages.form.save', {
                defaultMessage: 'Save',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
