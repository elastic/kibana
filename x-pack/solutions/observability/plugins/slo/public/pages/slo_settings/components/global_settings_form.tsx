/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiDescribedFormGroup,
  EuiFieldNumber,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { SLI_RETENTION_MAX_PERIOD_DAYS, SLI_RETENTION_MIN_PERIOD_DAYS } from '@kbn/slo-constants';
import type { GetSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import { SLI_INDEX_ROUNDINGS } from '@kbn/slo-schema';
import moment from 'moment';
import React, { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { usePutGlobalSettings } from '../hooks/use_put_global_settings';
import { GlobalSettingsOverrideCallout } from './global_settings_override_callout';
import { needsSliRetentionConfirmation } from './needs_sli_retention_confirmation';
import { SLI_INDEX_ROUNDING_LABELS } from './sli_index_rounding_labels';
import { SliRetentionConfirmModal } from './sli_retention_confirm_modal';
import { SliRoundingSavedCallout } from './sli_rounding_saved_callout';
import { SliRoundingScheduleTable } from './sli_rounding_schedule_table';
import type {
  GlobalSettingsFormValues,
  GlobalSettingsUpdate,
  SliIndexRoundingValue,
} from './to_global_settings_update';
import { toGlobalSettingsFormValues, toGlobalSettingsUpdate } from './to_global_settings_update';

const ROUNDING_OPTIONS = SLI_INDEX_ROUNDINGS.map((rounding) => ({
  value: rounding,
  text: SLI_INDEX_ROUNDING_LABELS[rounding],
}));

interface Props {
  settings: GetSLOGlobalSettingsResponse;
  onRefresh: () => void;
  isRefreshing: boolean;
}

export function GlobalSettingsForm({ settings, onRefresh, isRefreshing }: Props) {
  const { sliRetention, sliIndexRounding } = settings;
  const isOverridden = sliRetention.effective.source === 'config';

  const { mutate: updateGlobalSettings, isLoading: isUpdating } = usePutGlobalSettings();
  const [pendingUpdate, setPendingUpdate] = useState<GlobalSettingsUpdate | undefined>();
  const [savedRounding, setSavedRounding] = useState<
    SliIndexRoundingValue['rounding'] | undefined
  >();

  const isSavedRoundingScheduled =
    savedRounding !== undefined && sliIndexRounding.schedule?.at(-1)?.rounding === savedRounding;
  if (isSavedRoundingScheduled) {
    setSavedRounding(undefined);
  }

  const {
    control,
    reset,
    handleSubmit,
    formState: { isDirty, isValid },
    getFieldState,
    setValue,
    watch,
  } = useForm<GlobalSettingsFormValues>({
    values: toGlobalSettingsFormValues(settings),
    mode: 'all',
  });

  const isRetentionEnabled = watch('sliRetention.enabled');

  const save = (update: GlobalSettingsUpdate) => {
    updateGlobalSettings(update, {
      onSuccess: () => {
        if (update.sliIndexRounding) {
          setSavedRounding(update.sliIndexRounding.rounding);
        }
      },
    });
  };

  const onSubmit = handleSubmit((next) => {
    const update = toGlobalSettingsUpdate({ stored: settings, next });
    if (
      update.sliRetention &&
      needsSliRetentionConfirmation({ stored: sliRetention, next: update.sliRetention })
    ) {
      setPendingUpdate(update);
      return;
    }
    save(update);
  });

  const enableLabel = i18n.translate('xpack.slo.globalSettings.retentionSwitchLabel', {
    defaultMessage: 'Enable SLI retention',
  });

  return (
    <>
      {isOverridden && (
        <>
          <GlobalSettingsOverrideCallout effective={sliRetention.effective} />
          <EuiSpacer size="m" />
        </>
      )}
      <EuiForm component="form" onSubmit={onSubmit} data-test-subj="sloGlobalSettingsForm">
        <EuiDescribedFormGroup
          title={
            <h3>
              {i18n.translate('xpack.slo.globalSettings.sliRetentionTitle', {
                defaultMessage: 'SLI retention',
              })}
            </h3>
          }
          description={
            <p>
              {i18n.translate('xpack.slo.globalSettings.sliRetentionDescription', {
                defaultMessage:
                  'Delete SLI data older than the retention period. Summary data is not affected.',
              })}
            </p>
          }
        >
          <EuiFormRow label={enableLabel}>
            <Controller
              name="sliRetention.enabled"
              control={control}
              render={({ field: { ref, onChange, value, ...field } }) => (
                <EuiSwitch
                  {...field}
                  label={enableLabel}
                  checked={value}
                  disabled={isUpdating}
                  data-test-subj="sloGlobalSettingsRetentionSwitch"
                  onChange={(e) => {
                    onChange(e.target.checked);
                    // The period is disabled with retention off, so an invalid value could not be fixed.
                    if (!e.target.checked && getFieldState('sliRetention.periodDays').invalid) {
                      setValue('sliRetention.periodDays', sliRetention.periodDays, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                    }
                  }}
                />
              )}
            />
          </EuiFormRow>
          <Controller
            name="sliRetention.periodDays"
            control={control}
            rules={{
              min: SLI_RETENTION_MIN_PERIOD_DAYS,
              max: SLI_RETENTION_MAX_PERIOD_DAYS,
              validate: Number.isInteger,
            }}
            render={({ field: { ref, onChange, value, ...field }, fieldState }) => (
              <EuiFormRow
                label={i18n.translate('xpack.slo.globalSettings.retentionPeriodLabel', {
                  defaultMessage: 'Retention period',
                })}
                helpText={i18n.translate('xpack.slo.globalSettings.retentionPeriodHelpText', {
                  defaultMessage: 'Between {min} and {max} days.',
                  values: {
                    min: SLI_RETENTION_MIN_PERIOD_DAYS,
                    max: SLI_RETENTION_MAX_PERIOD_DAYS,
                  },
                })}
                isInvalid={fieldState.invalid}
                error={i18n.translate('xpack.slo.globalSettings.retentionPeriodError', {
                  defaultMessage: 'Enter a whole number of days between {min} and {max}.',
                  values: {
                    min: SLI_RETENTION_MIN_PERIOD_DAYS,
                    max: SLI_RETENTION_MAX_PERIOD_DAYS,
                  },
                })}
              >
                <EuiFieldNumber
                  {...field}
                  value={value}
                  min={SLI_RETENTION_MIN_PERIOD_DAYS}
                  max={SLI_RETENTION_MAX_PERIOD_DAYS}
                  step={1}
                  isInvalid={fieldState.invalid}
                  disabled={!isRetentionEnabled || isUpdating}
                  data-test-subj="sloGlobalSettingsRetentionPeriod"
                  onChange={(e) => onChange(Number(e.target.value))}
                  append={i18n.translate('xpack.slo.globalSettings.retentionPeriodUnit', {
                    defaultMessage: 'days',
                  })}
                />
              </EuiFormRow>
            )}
          />
        </EuiDescribedFormGroup>

        <EuiDescribedFormGroup
          title={
            <h3>
              {i18n.translate('xpack.slo.globalSettings.sliIndexRoundingTitle', {
                defaultMessage: 'SLI index rounding',
              })}
            </h3>
          }
          description={
            <>
              <p>
                {i18n.translate('xpack.slo.globalSettings.sliIndexRoundingDescription', {
                  defaultMessage:
                    'The period covered by each SLI index, for every SLO. Keep the default unless the SLI data grows a lot: pick weekly above about 4,000 SLO instances and daily above about 19,000.',
                })}
              </p>
              <p>
                {i18n.translate('xpack.slo.globalSettings.sliIndexRoundingChangeDescription', {
                  defaultMessage:
                    'A change applies from the next UTC day, or from the start of the scheduled segment when there is one. A saved rounding can be changed but not reset to the default.',
                })}
              </p>
            </>
          }
        >
          {savedRounding && (
            <>
              <SliRoundingSavedCallout
                rounding={savedRounding}
                schedule={sliIndexRounding.schedule}
                onRefresh={onRefresh}
                isRefreshing={isRefreshing}
              />
              <EuiSpacer size="m" />
            </>
          )}
          <Controller
            name="sliIndexRounding.rounding"
            control={control}
            render={({ field: { ref, ...field } }) => (
              <EuiFormRow
                label={i18n.translate('xpack.slo.globalSettings.roundingLabel', {
                  defaultMessage: 'Rounding',
                })}
                helpText={
                  sliIndexRounding.source === 'default' || sliIndexRounding.updatedAt === null
                    ? i18n.translate('xpack.slo.globalSettings.roundingDefaultHelpText', {
                        defaultMessage:
                          'Default rounding. Elastic picks it once from the SLI volume, or uses monthly.',
                      })
                    : i18n.translate('xpack.slo.globalSettings.roundingSavedHelpText', {
                        defaultMessage: 'Saved on {date}.',
                        values: { date: moment(sliIndexRounding.updatedAt).format('LLL') },
                      })
                }
              >
                <EuiSelect
                  {...field}
                  options={ROUNDING_OPTIONS}
                  disabled={isUpdating}
                  data-test-subj="sloGlobalSettingsRoundingSelect"
                />
              </EuiFormRow>
            )}
          />
          <EuiFormRow
            fullWidth
            label={i18n.translate('xpack.slo.globalSettings.roundingScheduleLabel', {
              defaultMessage: 'Rounding schedule',
            })}
          >
            <SliRoundingScheduleTable schedule={sliIndexRounding.schedule} />
          </EuiFormRow>
        </EuiDescribedFormGroup>

        <EuiSpacer size="m" />
        <EuiFlexGroup justifyContent="flexEnd">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              isLoading={isUpdating}
              data-test-subj="sloGlobalSettingsCancelButton"
              onClick={() => reset()}
              isDisabled={!isDirty}
            >
              {i18n.translate('xpack.slo.globalSettings.cancelButtonLabel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              isLoading={isUpdating}
              data-test-subj="sloGlobalSettingsSaveButton"
              color="primary"
              fill
              type="submit"
              isDisabled={!isDirty || !isValid}
            >
              {i18n.translate('xpack.slo.globalSettings.applyButtonLabel', {
                defaultMessage: 'Apply',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiForm>
      {pendingUpdate?.sliRetention && (
        <SliRetentionConfirmModal
          periodDays={pendingUpdate.sliRetention.periodDays}
          isOverridden={isOverridden}
          onCancel={() => setPendingUpdate(undefined)}
          onConfirm={() => {
            save(pendingUpdate);
            setPendingUpdate(undefined);
          }}
        />
      )}
    </>
  );
}
