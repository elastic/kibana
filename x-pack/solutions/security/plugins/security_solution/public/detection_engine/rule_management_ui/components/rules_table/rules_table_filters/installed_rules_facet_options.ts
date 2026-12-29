/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { Type } from '@kbn/securitysolution-io-ts-alerting-types';
import type { RuleExecutionStatus, Severity } from '../../../../../../common/api/detection_engine';
import type { GranularRulesFacetCategory } from '../../../../../../common/api/detection_engine/rule_management';
import { SEVERITY_COLOR } from '../../../../../common/utils/risk_color_palette';
import {
  getCapitalizedStatusText,
  getStatusColor,
} from '../../../../common/components/rule_execution_status/utils';
import * as translations from '../../../../common/translations';
import {
  EQL_TYPE_TITLE,
  ESQL_TYPE_TITLE,
  ML_TYPE_TITLE,
  NEW_TERMS_TYPE_TITLE,
  QUERY_TYPE_TITLE,
  THRESHOLD_TYPE_TITLE,
  THREAT_MATCH_TYPE_TITLE,
} from '../../../../rule_creation_ui/components/select_rule_type/translations';
import { RULE_TYPE_FIELD_LABEL } from '../../../../rule_management/components/rule_details/translations';
import type { FilterOptions } from '../../../../rule_management/logic';

export interface FacetOption {
  value: string;
  label: string;
  isSelected: boolean;
  color?: string;
  toggle: () => void;
}

export interface FacetGroup {
  key: GranularRulesFacetCategory;
  label: string;
  options: FacetOption[];
}

const RULE_TYPE_LABELS: Record<Type, string> = {
  query: QUERY_TYPE_TITLE,
  saved_query: i18n.translate('xpack.securitySolution.rules.facets.savedQuery', {
    defaultMessage: 'Saved query',
  }),
  eql: EQL_TYPE_TITLE,
  esql: ESQL_TYPE_TITLE,
  threshold: THRESHOLD_TYPE_TITLE,
  threat_match: THREAT_MATCH_TYPE_TITLE,
  new_terms: NEW_TERMS_TYPE_TITLE,
  machine_learning: ML_TYPE_TITLE,
};

const SEVERITY_LABELS: Record<Severity, string> = {
  critical: i18n.translate('xpack.securitySolution.rules.facets.critical', {
    defaultMessage: 'Critical',
  }),
  high: i18n.translate('xpack.securitySolution.rules.facets.high', {
    defaultMessage: 'High',
  }),
  medium: i18n.translate('xpack.securitySolution.rules.facets.medium', {
    defaultMessage: 'Medium',
  }),
  low: i18n.translate('xpack.securitySolution.rules.facets.low', {
    defaultMessage: 'Low',
  }),
};

const LAST_RESPONSES: Array<{ value: string; status: RuleExecutionStatus }> = [
  { value: 'succeeded', status: 'succeeded' },
  { value: 'warning', status: 'partial failure' },
  { value: 'failed', status: 'failed' },
];

const multiSelectOption = <Value extends string>(
  value: Value,
  label: string,
  selection: Value[],
  onChange: (values: Value[]) => void
): FacetOption => {
  const isSelected = selection.includes(value);
  return {
    value,
    label,
    isSelected,
    toggle: () =>
      onChange(
        isSelected ? selection.filter((selected) => selected !== value) : [...selection, value]
      ),
  };
};

export const getInstalledRulesFacetGroups = (
  filterOptions: FilterOptions,
  onChange: (options: Partial<FilterOptions>) => void
): FacetGroup[] => {
  const { enabled, showCustomRules, showElasticRules, ruleExecutionStatus, ruleTypes, severities } =
    filterOptions;

  return [
    {
      key: 'enabled',
      label: i18n.translate('xpack.securitySolution.rules.facets.status', {
        defaultMessage: 'Status',
      }),
      options: [
        {
          value: 'true',
          label: translations.ENABLED_RULES,
          isSelected: enabled === true,
          toggle: () => onChange({ enabled: enabled === true ? undefined : true }),
        },
        {
          value: 'false',
          label: translations.DISABLED_RULES,
          isSelected: enabled === false,
          toggle: () => onChange({ enabled: enabled === false ? undefined : false }),
        },
      ],
    },
    {
      key: 'source',
      label: i18n.translate('xpack.securitySolution.rules.facets.source', {
        defaultMessage: 'Source',
      }),
      options: [
        {
          value: 'true',
          label: translations.ELASTIC_RULES,
          isSelected: showElasticRules,
          toggle: () =>
            onChange({
              showElasticRules: !showElasticRules,
              showCustomRules: false,
            }),
        },
        {
          value: 'false',
          label: translations.CUSTOM_RULES,
          isSelected: showCustomRules,
          toggle: () =>
            onChange({
              showCustomRules: !showCustomRules,
              showElasticRules: false,
            }),
        },
      ],
    },
    {
      key: 'lastRunOutcome',
      label: translations.COLUMN_LAST_RESPONSE,
      options: LAST_RESPONSES.map(({ value, status }) => ({
        value,
        label: getCapitalizedStatusText(status) ?? value,
        color: getStatusColor(status),
        isSelected: ruleExecutionStatus === status,
        toggle: () =>
          onChange({
            ruleExecutionStatus: ruleExecutionStatus === status ? undefined : status,
          }),
      })),
    },
    {
      key: 'type',
      label: RULE_TYPE_FIELD_LABEL,
      options: (Object.keys(RULE_TYPE_LABELS) as Type[]).map((value) =>
        multiSelectOption(value, RULE_TYPE_LABELS[value], ruleTypes ?? [], (values) =>
          onChange({ ruleTypes: values.length ? values : undefined })
        )
      ),
    },
    {
      key: 'severity',
      label: translations.COLUMN_SEVERITY,
      options: (Object.keys(SEVERITY_LABELS) as Severity[]).map((value) => ({
        ...multiSelectOption(value, SEVERITY_LABELS[value], severities ?? [], (values) =>
          onChange({ severities: values.length ? values : undefined })
        ),
        color: SEVERITY_COLOR[value],
      })),
    },
  ];
};

export const getTagOption = (
  tag: string,
  selection: string[],
  onChange: (options: Partial<FilterOptions>) => void
): FacetOption => multiSelectOption(tag, tag, selection, (tags) => onChange({ tags }));
