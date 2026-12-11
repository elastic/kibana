/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiComboBox, EuiFieldText, EuiFlexGroup, EuiFlexItem, EuiFormRow } from '@elastic/eui';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { ESQLLangEditor } from '@kbn/esql/public';
import { i18n } from '@kbn/i18n';
import { ALL_VALUE } from '@kbn/slo-schema';
import React from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import type { CreateSLOForm } from '../../../types';
import { OptionalText } from '../../common/optional_text';

type AggregationField = 'indicator.params.good' | 'indicator.params.total';

export function EsqlCustomIndicatorTypeForm() {
  const { control } = useFormContext<CreateSLOForm>();

  const renderAggregationField = (
    name: AggregationField,
    label: string,
    placeholder: string,
    dataTestSubj: string
  ) => (
    <EuiFlexItem>
      <Controller
        name={name}
        control={control}
        rules={{ required: true }}
        render={({ field: { ref, value, ...field }, fieldState }) => (
          <EuiFormRow
            fullWidth
            label={label}
            helpText={AGGREGATION_HELP_TEXT}
            isInvalid={fieldState.invalid}
          >
            <EuiFieldText
              {...field}
              // good / total are typed as the union of every indicator's params
              value={typeof value === 'string' ? value : ''}
              fullWidth
              required
              isInvalid={fieldState.invalid}
              placeholder={placeholder}
              data-test-subj={dataTestSubj}
            />
          </EuiFormRow>
        )}
      />
    </EuiFlexItem>
  );

  return (
    <EuiFlexGroup direction="column" gutterSize="m">
      <EuiFlexItem>
        <KbnInfoCallout
          size="s"
          title={EXAMPLES_TITLE}
          data-test-subj="esqlCustomIndicatorFormExamples"
          text={
            <>
              <p>{EXAMPLE_EVENTS}</p>
              <p>{EXAMPLE_COUNTERS}</p>
            </>
          }
        />
      </EuiFlexItem>

      <EuiFlexItem>
        <Controller
          name="indicator.params.query"
          control={control}
          rules={{ required: true }}
          render={({ field, fieldState }) => (
            <EuiFormRow
              fullWidth
              label={QUERY_LABEL}
              helpText={QUERY_HELP_TEXT}
              isInvalid={fieldState.invalid}
              data-test-subj="esqlCustomIndicatorFormQueryRow"
            >
              <ESQLLangEditor
                dataTestSubj="esqlCustomIndicatorFormQueryEditor"
                query={{ esql: field.value ?? '' }}
                onTextLangQueryChange={({ esql }) => field.onChange(esql)}
                onTextLangQuerySubmit={async () => {}}
                disableAutoFocus
                editorIsInline
                expandToFitQueryOnMount
                hasOutline
                hideRunQueryButton
              />
            </EuiFormRow>
          )}
        />
      </EuiFlexItem>

      {renderAggregationField(
        'indicator.params.good',
        GOOD_LABEL,
        'COUNT(*) WHERE http.response.status_code < 500',
        'esqlCustomIndicatorFormGoodInput'
      )}
      {renderAggregationField(
        'indicator.params.total',
        TOTAL_LABEL,
        'COUNT(*)',
        'esqlCustomIndicatorFormTotalInput'
      )}

      <EuiFlexItem>
        <Controller
          name="indicator.params.timestampField"
          control={control}
          rules={{ required: true }}
          render={({ field: { ref, ...field }, fieldState }) => (
            <EuiFormRow
              fullWidth
              label={TIMESTAMP_LABEL}
              helpText={TIMESTAMP_HELP_TEXT}
              isInvalid={fieldState.invalid}
            >
              <EuiFieldText
                {...field}
                fullWidth
                required
                isInvalid={fieldState.invalid}
                placeholder="@timestamp"
                data-test-subj="esqlCustomIndicatorFormTimestampFieldInput"
              />
            </EuiFormRow>
          )}
        />
      </EuiFlexItem>

      <EuiFlexItem>
        <Controller
          name="groupBy"
          control={control}
          defaultValue={[ALL_VALUE]}
          render={({ field }) => {
            const selectedOptions = [field.value ?? []]
              .flat()
              .filter((value) => !!value && value !== ALL_VALUE)
              .map((value) => ({ label: value, value }));

            return (
              <EuiFormRow
                fullWidth
                label={GROUP_BY_LABEL}
                helpText={GROUP_BY_HELP_TEXT}
                labelAppend={<OptionalText />}
              >
                <EuiComboBox<string>
                  fullWidth
                  noSuggestions
                  isClearable
                  placeholder={GROUP_BY_PLACEHOLDER}
                  aria-label={GROUP_BY_LABEL}
                  selectedOptions={selectedOptions}
                  onCreateOption={(value) => {
                    const trimmed = value.trim();
                    if (!trimmed) {
                      return;
                    }
                    field.onChange([
                      ...selectedOptions.map((option) => option.label).filter((v) => v !== trimmed),
                      trimmed,
                    ]);
                  }}
                  onChange={(selected) => {
                    field.onChange(
                      selected.length ? selected.map((option) => option.label) : [ALL_VALUE]
                    );
                  }}
                  data-test-subj="esqlCustomIndicatorFormGroupByInput"
                />
              </EuiFormRow>
            );
          }}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

const EXAMPLES_TITLE = i18n.translate('xpack.slo.sloEdit.sliType.esqlCustom.examples.title', {
  defaultMessage: 'Examples',
});

const EXAMPLE_EVENTS = i18n.translate('xpack.slo.sloEdit.sliType.esqlCustom.examples.events', {
  defaultMessage:
    'Events: query "FROM logs-*", good "COUNT(*) WHERE http.response.status_code < 500", total "COUNT(*)".',
});

const EXAMPLE_COUNTERS = i18n.translate('xpack.slo.sloEdit.sliType.esqlCustom.examples.counters', {
  defaultMessage:
    'Counters: query "TS metrics-*", good "SUM(INCREASE(requests_ok))", total "SUM(INCREASE(requests_total))".',
});

const QUERY_LABEL = i18n.translate('xpack.slo.sloEdit.sliType.esqlCustom.query', {
  defaultMessage: 'ES|QL query',
});

const QUERY_HELP_TEXT = i18n.translate('xpack.slo.sloEdit.sliType.esqlCustom.query.helpText', {
  defaultMessage:
    'Must start with FROM or TS and must not aggregate. Filters (WHERE) and EVAL are allowed; the SLO adds the STATS … BY itself.',
});

const GOOD_LABEL = i18n.translate('xpack.slo.sloEdit.sliType.esqlCustom.good', {
  defaultMessage: 'Good events',
});

const TOTAL_LABEL = i18n.translate('xpack.slo.sloEdit.sliType.esqlCustom.total', {
  defaultMessage: 'Total events',
});

const AGGREGATION_HELP_TEXT = i18n.translate(
  'xpack.slo.sloEdit.sliType.esqlCustom.aggregation.helpText',
  { defaultMessage: 'ES|QL aggregate expression' }
);

const TIMESTAMP_LABEL = i18n.translate('xpack.slo.sloEdit.sliType.esqlCustom.timestampField', {
  defaultMessage: 'Timestamp field',
});

const TIMESTAMP_HELP_TEXT = i18n.translate(
  'xpack.slo.sloEdit.sliType.esqlCustom.timestampField.helpText',
  { defaultMessage: 'Date field used to bucket the events in time.' }
);

const GROUP_BY_LABEL = i18n.translate('xpack.slo.sloEdit.sliType.esqlCustom.groupBy', {
  defaultMessage: 'Group by',
});

const GROUP_BY_HELP_TEXT = i18n.translate('xpack.slo.sloEdit.sliType.esqlCustom.groupBy.helpText', {
  defaultMessage: 'Type a field name returned by the query and press Enter.',
});

const GROUP_BY_PLACEHOLDER = i18n.translate(
  'xpack.slo.sloEdit.sliType.esqlCustom.groupBy.placeholder',
  { defaultMessage: 'Optional fields to group by' }
);
