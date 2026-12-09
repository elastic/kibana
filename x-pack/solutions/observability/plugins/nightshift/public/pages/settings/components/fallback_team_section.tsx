/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiComboBox, EuiForm, EuiFormRow, type EuiComboBoxOptionOption } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { isAccepted } from '@kbn/nightshift-investigations-plugin/common';
import { useOwnershipTeams } from '../../../data/ownership/use_ownership_api';
import type { UseFallbackTeamResult } from '../../../hooks/use_fallback_team';
import { SettingsSection, SettingsSectionRow } from './settings_section';

/**
 * Fallback team: which active team takes an investigation when nobody has confirmed the owner of
 * its alerted service. Empty (the default) leaves such investigations unrouted.
 */
export const FallbackTeamSection = ({
  fallbackTeam,
  setFallbackTeam,
  isSaving,
  canEdit,
}: UseFallbackTeamResult & { canEdit: boolean }) => {
  const { data, isLoading } = useOwnershipTeams();
  const options = useMemo<Array<EuiComboBoxOptionOption<string>>>(
    () =>
      (data?.teams ?? [])
        .filter((team) => isAccepted(team.status))
        .map((team) => ({ label: team.name, value: team.slug })),
    [data?.teams]
  );
  const selected = fallbackTeam
    ? [
        options.find(({ value }) => value === fallbackTeam) ?? {
          label: fallbackTeam,
          value: fallbackTeam,
        },
      ]
    : [];

  return (
    <SettingsSection
      title={i18n.translate('xpack.nightshift.settings.fallbackTeamSectionTitle', {
        defaultMessage: 'Routing',
      })}
      data-test-subj="nightshiftFallbackTeamSection"
    >
      <SettingsSectionRow
        title={i18n.translate('xpack.nightshift.settings.fallbackTeamTitle', {
          defaultMessage: 'Fallback team',
        })}
        description={
          <p>
            {i18n.translate('xpack.nightshift.settings.fallbackTeamHelpText', {
              defaultMessage:
                'Takes an investigation when nobody has confirmed the owner of the service the alert fired on. Leave empty to leave those investigations unrouted.',
            })}
          </p>
        }
      >
        <EuiForm component="div" fullWidth>
          <EuiFormRow fullWidth>
            <EuiComboBox<string>
              compressed
              fullWidth
              isClearable
              singleSelection={{ asPlainText: true }}
              placeholder={i18n.translate('xpack.nightshift.settings.fallbackTeamPlaceholder', {
                defaultMessage: 'No fallback team',
              })}
              aria-label={i18n.translate('xpack.nightshift.settings.fallbackTeamAria', {
                defaultMessage: 'Fallback team',
              })}
              options={options}
              selectedOptions={selected}
              isLoading={isLoading}
              isDisabled={!canEdit || isSaving}
              onChange={(next) => void setFallbackTeam(next[0]?.value ?? '')}
              data-test-subj="nightshiftFallbackTeamComboBox"
            />
          </EuiFormRow>
        </EuiForm>
      </SettingsSectionRow>
    </SettingsSection>
  );
};
