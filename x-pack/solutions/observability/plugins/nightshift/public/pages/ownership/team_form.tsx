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
  EuiLink,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { OwnershipTeam } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { useOwnershipTeams, type TeamWrite } from '../../data/ownership/use_ownership_api';
import { LastSetLine } from './freshness';
import { TeamComboBox } from './team_combo_box';
import { FIELD_LABELS } from './to_confirm';

export type FormField =
  | 'name'
  | 'aliases'
  | 'slack_channel'
  | 'pagerduty'
  | 'email'
  | 'fallback_team';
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
    defaultMessage: 'Aliases',
  }),
  slack_channel: FIELD_LABELS.slack_channel,
  pagerduty: FIELD_LABELS.pagerduty,
  email: FIELD_LABELS.email,
  fallback_team: FIELD_LABELS.fallback_team,
};

/** An example of what to enter, shown muted in the empty field. */
export const PLACEHOLDERS: Record<FormField, string> = {
  name: i18n.translate('xpack.nightshift.ownershipPages.form.namePlaceholder', {
    defaultMessage: 'Checkout',
  }),
  aliases: i18n.translate('xpack.nightshift.ownershipPages.form.aliasesPlaceholder', {
    defaultMessage: 'Checkout Squad, team-checkout',
  }),
  slack_channel: i18n.translate('xpack.nightshift.ownershipPages.form.slackPlaceholder', {
    defaultMessage: '#checkout-oncall',
  }),
  pagerduty: i18n.translate('xpack.nightshift.ownershipPages.form.pagerdutyPlaceholder', {
    defaultMessage: 'https://your-company.pagerduty.com/teams/PABC123',
  }),
  email: i18n.translate('xpack.nightshift.ownershipPages.form.emailPlaceholder', {
    defaultMessage: 'checkout-team@your-company.com',
  }),
  fallback_team: i18n.translate('xpack.nightshift.ownershipPages.form.fallbackPlaceholder', {
    defaultMessage: 'Platform SRE',
  }),
};

/** One line under each field: what it is for. */
export const HELP_TEXT: Record<FormField, string> = {
  name: i18n.translate('xpack.nightshift.ownershipPages.form.nameHelp', {
    defaultMessage: 'What people call the team.',
  }),
  aliases: i18n.translate('xpack.nightshift.ownershipPages.form.aliasesHelp', {
    defaultMessage:
      'Other names for this team in PagerDuty, Rootly, GitHub or Slack. Type one and press Enter. Imports use them to match the same team.',
  }),
  slack_channel: i18n.translate('xpack.nightshift.ownershipPages.form.slackHelp', {
    defaultMessage: 'The channel to reach this team in. Start with #. Nothing is sent to it yet.',
  }),
  pagerduty: i18n.translate('xpack.nightshift.ownershipPages.form.pagerdutyHelp', {
    defaultMessage: "The team's PagerDuty page, or its name there.",
  }),
  email: i18n.translate('xpack.nightshift.ownershipPages.form.emailHelp', {
    defaultMessage: "A shared address for the team, not a person's.",
  }),
  fallback_team: i18n.translate('xpack.nightshift.ownershipPages.form.fallbackHelp', {
    defaultMessage: "Another team to use when this team can't be reached. Pick from your teams.",
  }),
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A light check on one field; an empty field is always fine. Undefined when the value is fine. */
export const fieldError = (field: FormField, raw: string): string | undefined => {
  const value = raw.trim();
  if (!value) {
    return undefined;
  }
  if (field === 'slack_channel' && !value.startsWith('#')) {
    return i18n.translate('xpack.nightshift.ownershipPages.form.slackError', {
      defaultMessage: 'Slack channels start with #.',
    });
  }
  if (field === 'email' && !EMAIL.test(value)) {
    return i18n.translate('xpack.nightshift.ownershipPages.form.emailError', {
      defaultMessage: 'Enter an address like team@your-company.com.',
    });
  }
  if (field === 'pagerduty' && /^http/i.test(value)) {
    try {
      const url = new URL(value);
      if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) {
        throw new Error('not a web address');
      }
    } catch {
      return i18n.translate('xpack.nightshift.ownershipPages.form.pagerdutyError', {
        defaultMessage:
          'Enter a full web address, like https://your-company.pagerduty.com/teams/PABC123, or the name in PagerDuty.',
      });
    }
  }
  return undefined;
};

/** Aliases as pills: type one and press Enter (or a comma). */
const AliasesBox = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => {
  const aliases = value
    .split(',')
    .map((alias) => alias.trim())
    .filter(Boolean);
  return (
    <EuiComboBox
      fullWidth
      compressed
      delimiter=","
      noSuggestions
      placeholder={PLACEHOLDERS.aliases}
      options={[]}
      selectedOptions={aliases.map((label) => ({ label }))}
      onChange={(picked) => onChange(picked.map(({ label }) => label).join(', '))}
      onCreateOption={(created) => {
        const label = created.trim();
        if (label && !aliases.includes(label)) {
          onChange([...aliases, label].join(', '));
        }
      }}
      aria-label={LABELS.aliases}
      data-test-subj="nightshiftTeamForm-aliases"
    />
  );
};

/** Fallback: one of the other teams, searchable, Confirmed first. */
const FallbackSelect = ({
  value,
  self,
  onChange,
}: {
  value: string;
  self?: string;
  onChange: (value: string) => void;
}) => {
  const { data } = useOwnershipTeams();
  return (
    <TeamComboBox
      teams={data?.teams ?? []}
      exclude={self}
      value={value || undefined}
      onChange={(slug) => onChange(slug ?? '')}
      placeholder={PLACEHOLDERS.fallback_team}
      ariaLabel={LABELS.fallback_team}
      testSubject="nightshiftTeamForm-fallback_team"
    />
  );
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
  const errors = Object.fromEntries(
    FIELDS.map((field) => [field, fieldError(field, values[field])])
  ) as Record<FormField, string | undefined>;
  const canSave =
    values.name.trim().length > 0 &&
    Object.keys(body).length > 0 &&
    FIELDS.every((field) => !errors[field]);

  return (
    <EuiFlyout
      onClose={onClose}
      size="s"
      ownFocus
      // A form over the team's flyout stands on its own; it does not join that flyout's session.
      session="never"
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
            <EuiFormRow
              key={field}
              label={LABELS[field]}
              helpText={HELP_TEXT[field]}
              isInvalid={Boolean(errors[field])}
              error={
                errors[field] ? (
                  <>
                    {errors[field]}
                    {field === 'slack_channel' ? (
                      <>
                        {' '}
                        <EuiLink
                          onClick={() =>
                            setValues({
                              ...values,
                              slack_channel: `#${values.slack_channel.trim()}`,
                            })
                          }
                          data-test-subj="nightshiftTeamFormAddHash"
                        >
                          {i18n.translate('xpack.nightshift.ownershipPages.form.addHash', {
                            defaultMessage: 'Add #',
                          })}
                        </EuiLink>
                      </>
                    ) : null}
                  </>
                ) : undefined
              }
              fullWidth
            >
              <>
                <LastSetLine lastSet={team?.meta?.[field]?.last_set} />
                {field === 'fallback_team' ? (
                  <FallbackSelect
                    value={values.fallback_team}
                    self={team?.slug}
                    onChange={(next) => setValues({ ...values, fallback_team: next })}
                  />
                ) : field === 'aliases' ? (
                  <AliasesBox
                    value={values.aliases}
                    onChange={(next) => setValues({ ...values, aliases: next })}
                  />
                ) : (
                  <EuiFieldText
                    fullWidth
                    compressed
                    placeholder={PLACEHOLDERS[field]}
                    isInvalid={Boolean(errors[field])}
                    value={values[field]}
                    onChange={(event) => setValues({ ...values, [field]: event.target.value })}
                    data-test-subj={`nightshiftTeamForm-${field}`}
                  />
                )}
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
