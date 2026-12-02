/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import { EuiComboBox, EuiFieldNumber, EuiFormRow, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { SignificantEventFilters } from '@kbn/nightshift-investigations-plugin/common';
import { useSourcesById } from '../../../../../../data/sources/use_sources_by_id';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../../../../common/ebt_constants';
import type { TriggerFormValues } from '../../automation_form_values';
import { getSignificantEventFiltersError } from '../../validation';

const labels = {
  sources: i18n.translate('xpack.nightshift.automations.significantEventFilters.sourcesLabel', {
    defaultMessage: 'Nightshift sources',
  }),
  anySource: i18n.translate(
    'xpack.nightshift.automations.significantEventFilters.anySourcePlaceholder',
    {
      defaultMessage: 'Any monitored source',
    }
  ),
  confidence: i18n.translate(
    'xpack.nightshift.automations.significantEventFilters.confidenceLabel',
    {
      defaultMessage: 'Minimum confidence (%)',
    }
  ),
  anyConfidence: i18n.translate(
    'xpack.nightshift.automations.significantEventFilters.anyConfidencePlaceholder',
    {
      defaultMessage: 'Any confidence level',
    }
  ),
};

export const SignificantEventFiltersEditor = ({
  trigger,
  onChange,
  readOnly,
}: {
  trigger: Extract<TriggerFormValues, { kind: 'alert' }>;
  onChange: (trigger: TriggerFormValues) => void;
  readOnly: boolean;
}) => {
  const { sourcesById, getSourceTitle } = useSourcesById();
  const { sourceIds, minimumConfidence } = trigger.significantEventFilters ?? {};
  const error = getSignificantEventFiltersError(trigger);
  const sourceOption = (id: string): EuiComboBoxOptionOption<string> => ({
    key: id,
    value: id,
    label: getSourceTitle(id),
  });
  const confidencePercent =
    minimumConfidence === undefined ? '' : Number((minimumConfidence * 100).toPrecision(15));

  const update = (filters: SignificantEventFilters) => {
    onChange({
      ...trigger,
      significantEventFilters:
        filters.sourceIds?.length || filters.minimumConfidence !== undefined
          ? {
              ...(filters.sourceIds?.length ? { sourceIds: filters.sourceIds } : {}),
              ...(filters.minimumConfidence !== undefined
                ? { minimumConfidence: filters.minimumConfidence }
                : {}),
            }
          : undefined,
    });
  };

  return (
    <>
      <EuiSpacer size="s" />
      {(!readOnly || sourceIds?.length) && (
        <EuiFormRow label={labels.sources} fullWidth>
          {readOnly ? (
            <EuiText size="s">
              {i18n.formatList('disjunction', (sourceIds ?? []).map(getSourceTitle))}
            </EuiText>
          ) : (
            <EuiComboBox
              fullWidth
              compressed
              placeholder={labels.anySource}
              options={[...sourcesById.keys()].map(sourceOption)}
              selectedOptions={(sourceIds ?? []).map(sourceOption)}
              onChange={(options) =>
                update({
                  sourceIds: options.flatMap(({ value }) => (value ? [value] : [])),
                  minimumConfidence,
                })
              }
              data-test-subj="automationSignificantEventSources"
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.FILTER_AUTOMATION_BY_NIGHTSHIFT_SOURCE,
                element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
              })}
            />
          )}
        </EuiFormRow>
      )}
      {(!readOnly || minimumConfidence !== undefined) && (
        <EuiFormRow label={labels.confidence} fullWidth isInvalid={Boolean(error)} error={error}>
          {readOnly ? (
            <EuiText size="s">{confidencePercent}</EuiText>
          ) : (
            <EuiFieldNumber
              fullWidth
              compressed
              min={0}
              max={100}
              step="any"
              value={confidencePercent}
              placeholder={labels.anyConfidence}
              isInvalid={Boolean(error)}
              onChange={({ currentTarget }) =>
                update({
                  sourceIds,
                  minimumConfidence:
                    currentTarget.value === '' ? undefined : currentTarget.valueAsNumber / 100,
                })
              }
              data-test-subj="automationMinimumConfidence"
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.SET_AUTOMATION_MINIMUM_CONFIDENCE,
                element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
              })}
            />
          )}
        </EuiFormRow>
      )}
    </>
  );
};
