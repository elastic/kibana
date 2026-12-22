/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { i18n } from '@kbn/i18n';
import { EuiFormRow, EuiComboBox, useEuiTheme } from '@elastic/eui';
import type { HttpStart } from '@kbn/core/public';
import { useDebouncedValue } from '@kbn/react-hooks';
import type { ActionPolicyRoutingTagItem } from '@kbn/alerting-v2-schemas';
import { useFetchActionPolicyRoutingTags } from '../hooks/use_fetch_action_policy_routing_tags';
import { OPTIONAL_LABEL } from '../optional_field_label';
import {
  buildRoutingTagOption,
  renderRoutingTagOption,
  type RoutingTagOption,
} from './routing_tag_suggestion';

const ROUTING_TAGS_LABEL = i18n.translate('xpack.alertingV2.ruleForm.routingTagsLabel', {
  defaultMessage: 'Routing tags',
});

const SUGGESTION_ROW_HEIGHT_MULTIPLIER = 3;

export interface RoutingTagsInputProps {
  http: HttpStart;
  value: string[];
  onChange: (routingTags: string[]) => void;
  onBlur?: () => void;
  error?: string;
  compressed?: boolean;
  isDisabled?: boolean;
  'data-test-subj'?: string;
}

/** Routing tags input that suggests the routing tags action policies use. */
export const RoutingTagsInput = ({
  http,
  value,
  onChange,
  onBlur,
  error,
  compressed = false,
  isDisabled = false,
  'data-test-subj': dataTestSubj = 'routingTagsInput',
}: RoutingTagsInputProps) => {
  const { euiTheme } = useEuiTheme();
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedQuery = useDebouncedValue(searchQuery, 200);
  const { data, isLoading } = useFetchActionPolicyRoutingTags({ http, search: debouncedQuery });

  const suggestionOptions = (data?.items ?? []).map(buildRoutingTagOption);
  const selectedOptions: RoutingTagOption[] = value.map((tag) => ({ label: tag }));

  return (
    <EuiFormRow
      label={ROUTING_TAGS_LABEL}
      labelAppend={OPTIONAL_LABEL}
      helpText={i18n.translate('xpack.alertingV2.ruleForm.routingTagsHelpText', {
        defaultMessage: 'Action policies apply when they share at least one of these routing tags.',
      })}
      isInvalid={!!error}
      error={error}
      fullWidth
    >
      <EuiComboBox<ActionPolicyRoutingTagItem>
        aria-label={ROUTING_TAGS_LABEL}
        placeholder={i18n.translate('xpack.alertingV2.ruleForm.routingTagsPlaceholder', {
          defaultMessage: 'Add routing tags to link action policies',
        })}
        customOptionText={i18n.translate('xpack.alertingV2.ruleForm.routingTagsCustomOptionText', {
          defaultMessage: 'Add {searchValue} as a routing tag',
          values: { searchValue: '{searchValue}' },
        })}
        data-test-subj={dataTestSubj}
        async
        isCaseSensitive
        isLoading={isLoading}
        isDisabled={isDisabled}
        options={suggestionOptions}
        renderOption={renderRoutingTagOption}
        rowHeight={euiTheme.base * SUGGESTION_ROW_HEIGHT_MULTIPLIER}
        selectedOptions={selectedOptions}
        onSearchChange={setSearchQuery}
        onBlur={onBlur}
        onChange={(selected) => onChange(selected.map(({ label }) => label))}
        onCreateOption={(searchValue) => {
          const trimmed = searchValue.trim();
          if (trimmed.length > 0 && !value.includes(trimmed)) {
            onChange([...value, trimmed]);
          }
        }}
        isClearable={true}
        isInvalid={!!error}
        fullWidth
        compressed={compressed}
      />
    </EuiFormRow>
  );
};
