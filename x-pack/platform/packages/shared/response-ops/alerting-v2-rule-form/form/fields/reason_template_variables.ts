/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { QueryColumn } from '../hooks/use_query_columns';

export interface ReasonTemplateVariable {
  /** What goes between the braces, e.g. `data.host.name` or `rule.name`. */
  expression: string;
  /** Short hint shown next to the suggestion: the column type, or the rule field. */
  detail: string;
}

/**
 * Rule fields the executor exposes under `rule.` when it renders the reason. The server builds the
 * same set (`buildRuleContext` in `reason_template.ts`), so keep both lists in sync.
 */
export const REASON_RULE_VARIABLES: readonly ReasonTemplateVariable[] = [
  {
    expression: 'rule.id',
    detail: i18n.translate('xpack.alertingV2.ruleForm.reasonVariable.ruleId', {
      defaultMessage: 'Rule ID',
    }),
  },
  {
    expression: 'rule.name',
    detail: i18n.translate('xpack.alertingV2.ruleForm.reasonVariable.ruleName', {
      defaultMessage: 'Rule name',
    }),
  },
  {
    expression: 'rule.description',
    detail: i18n.translate('xpack.alertingV2.ruleForm.reasonVariable.ruleDescription', {
      defaultMessage: 'Rule description',
    }),
  },
  {
    expression: 'rule.tags',
    detail: i18n.translate('xpack.alertingV2.ruleForm.reasonVariable.ruleTags', {
      defaultMessage: 'Rule tags (use the join filter to print them)',
    }),
  },
  {
    expression: 'rule.version',
    detail: i18n.translate('xpack.alertingV2.ruleForm.reasonVariable.ruleVersion', {
      defaultMessage: 'Rule version',
    }),
  },
];

// A column such as `host.name` or `@timestamp` can be read with dot access. Anything else (spaces,
// dashes, brackets) needs the bracket form, which the executor also supports: `data["my col"]`.
const DOT_ACCESS_SEGMENT = /^[A-Za-z_@][\w@]*$/;

// The executor nests dotted columns, shortest first. When another column is a prefix of this one
// (`service.name` and `service.name.raw`), that prefix already holds a value, so the longer column
// is only reachable by its flat name and `data.service.name.raw` would render empty.
const hasPrefixColumn = (columnName: string, columnNames: ReadonlySet<string>): boolean => {
  const segments = columnName.split('.');
  return segments
    .slice(1)
    .some((_, index) => columnNames.has(segments.slice(0, index + 1).join('.')));
};

const toDataExpression = (columnName: string, columnNames: ReadonlySet<string>): string =>
  columnName.split('.').every((segment) => DOT_ACCESS_SEGMENT.test(segment)) &&
  !hasPrefixColumn(columnName, columnNames)
    ? `data.${columnName}`
    : `data[${JSON.stringify(columnName)}]`;

/** Variables a reason template can use: one `data.*` per output column, plus the `rule.*` set. */
export const buildReasonTemplateVariables = (
  columns: readonly QueryColumn[]
): ReasonTemplateVariable[] => {
  const columnNames = new Set(columns.map(({ name }) => name));
  return [
    ...columns.map(({ name, type }) => ({
      expression: toDataExpression(name, columnNames),
      detail: type,
    })),
    ...REASON_RULE_VARIABLES,
  ];
};
