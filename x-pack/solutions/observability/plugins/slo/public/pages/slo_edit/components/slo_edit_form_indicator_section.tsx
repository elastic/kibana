/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFormRow, EuiPanel, EuiSelect, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { assertNever } from '@kbn/std';
import React, { useMemo } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { SLI_OPTIONS } from '../constants';
import { useResetOnIndicatorTypeChange } from '../hooks/use_reset_on_indicator_type_change';
import type { CreateSLOForm, FormSettings } from '../types';
import { MAX_WIDTH } from '../constants';
import { ApmAvailabilityIndicatorTypeForm } from './indicator_section/apm_availability/apm_availability_indicator_type_form';
import { ApmLatencyIndicatorTypeForm } from './indicator_section/apm_latency/apm_latency_indicator_type_form';
import { CustomKqlIndicatorTypeForm } from './indicator_section/custom_kql/custom_kql_indicator_type_form';
import { EsqlCustomIndicatorTypeForm } from './indicator_section/esql_custom/esql_custom_indicator_type_form';
import { CustomMetricIndicatorTypeForm } from './indicator_section/custom_metric/custom_metric_type_form';
import { HistogramIndicatorTypeForm } from './indicator_section/histogram/histogram_indicator_type_form';
import { ProjectRoutingsSelector } from './indicator_section/project_routings_selector';
import { SyntheticsAvailabilityIndicatorTypeForm } from './indicator_section/synthetics_availability/synthetics_availability_indicator_type_form';
import { TimesliceMetricIndicatorTypeForm } from './indicator_section/timeslice_metric/timeslice_metric_indicator';

interface SloEditFormIndicatorSectionProps {
  formSettings: FormSettings;
}

export function SloEditFormIndicatorSection({ formSettings }: SloEditFormIndicatorSectionProps) {
  const { isEditMode = false, allowedIndicatorTypes = [] } = formSettings;
  const { control } = useFormContext<CreateSLOForm>();
  useResetOnIndicatorTypeChange({ isEditMode });

  const indicatorType = useWatch({ control, name: 'indicator.type' });

  const filteredSliOptions = useMemo(() => {
    if (allowedIndicatorTypes.length === 0) {
      return SLI_OPTIONS;
    }
    return SLI_OPTIONS.filter((option) => allowedIndicatorTypes.includes(option.value));
  }, [allowedIndicatorTypes]);

  const indicatorTypeForm = useMemo(() => {
    switch (indicatorType) {
      case 'sli.kql.custom':
        return <CustomKqlIndicatorTypeForm />;
      case 'sli.apm.transactionDuration':
        return <ApmLatencyIndicatorTypeForm />;
      case 'sli.apm.transactionErrorRate':
        return <ApmAvailabilityIndicatorTypeForm />;
      case 'sli.synthetics.availability':
        return <SyntheticsAvailabilityIndicatorTypeForm />;
      case 'sli.metric.custom':
        return <CustomMetricIndicatorTypeForm />;
      case 'sli.histogram.custom':
        return <HistogramIndicatorTypeForm />;
      case 'sli.metric.timeslice':
        return <TimesliceMetricIndicatorTypeForm />;
      case 'sli.esql.custom':
        return <EsqlCustomIndicatorTypeForm />;
      default:
        assertNever(indicatorType);
    }
  }, [indicatorType]);

  return (
    <EuiPanel
      hasBorder={false}
      hasShadow={false}
      paddingSize="none"
      style={{ maxWidth: MAX_WIDTH }}
      data-test-subj="sloEditFormIndicatorSection"
    >
      {!isEditMode && (
        <>
          <EuiFormRow label={indicatorLabel}>
            <Controller
              name="indicator.type"
              control={control}
              rules={{ required: true }}
              render={({ field: { ref, ...field } }) => (
                <EuiSelect
                  {...field}
                  required
                  data-test-subj="sloFormIndicatorTypeSelect"
                  options={filteredSliOptions}
                  aria-label={indicatorLabel}
                />
              )}
            />
          </EuiFormRow>
          <EuiSpacer size="xl" />
        </>
      )}
      <ProjectRoutingsSelector />
      {indicatorTypeForm}
    </EuiPanel>
  );
}

const indicatorLabel = i18n.translate('xpack.slo.sloEdit.definition.sliType', {
  defaultMessage: 'Choose the SLI type',
});
