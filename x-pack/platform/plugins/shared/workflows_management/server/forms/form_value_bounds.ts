/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { FormInputIssue } from '@kbn/workflows/spec/lib/form_inputs';

// Limits on a submitted value, whatever the form inputs allow. The route caps the body at 64 KB.
export const FORM_VALUE_MAX_DEPTH = 8;
export const FORM_VALUE_MAX_ITEMS = 1000;
export const FORM_VALUE_MAX_STRING_LENGTH = 10_000;

const TOO_LONG = i18n.translate('workflows.forms.valueTooLong', {
  defaultMessage: 'This value is too long. The limit is {max} characters.',
  values: { max: FORM_VALUE_MAX_STRING_LENGTH },
});

const TOO_DEEP = i18n.translate('workflows.forms.valueTooDeep', {
  defaultMessage: 'This value has too many nested levels. The limit is {max}.',
  values: { max: FORM_VALUE_MAX_DEPTH },
});

const TOO_MANY_ITEMS = i18n.translate('workflows.forms.valueTooManyItems', {
  defaultMessage: 'This value has too many items. The limit is {max}.',
  values: { max: FORM_VALUE_MAX_ITEMS },
});

/** The first limit the value breaks, or undefined. The depth limit also bounds the recursion. */
const findBoundIssue = (value: unknown, depth: number): string | undefined => {
  if (typeof value === 'string') {
    return value.length > FORM_VALUE_MAX_STRING_LENGTH ? TOO_LONG : undefined;
  }
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  if (depth >= FORM_VALUE_MAX_DEPTH) {
    return TOO_DEEP;
  }
  const keys = Array.isArray(value) ? [] : Object.keys(value);
  const items = Object.values(value);
  if (items.length > FORM_VALUE_MAX_ITEMS) {
    return TOO_MANY_ITEMS;
  }
  // An object key is a string the visitor sends too.
  if (keys.some((key) => key.length > FORM_VALUE_MAX_STRING_LENGTH)) {
    return TOO_LONG;
  }
  for (const item of items) {
    const issue = findBoundIssue(item, depth + 1);
    if (issue) {
      return issue;
    }
  }
  return undefined;
};

/** One issue for each field whose value breaks a limit, and one for too many fields. */
export const checkFormValueBounds = (values: Record<string, unknown>): FormInputIssue[] => {
  const entries = Object.entries(values);
  if (entries.length > FORM_VALUE_MAX_ITEMS) {
    return [{ path: [], message: TOO_MANY_ITEMS }];
  }
  return entries.flatMap(([name, value]) => {
    const message = findBoundIssue(value, 1);
    return message ? [{ path: [name], message }] : [];
  });
};
