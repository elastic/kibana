/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { TableId } from '@kbn/securitysolution-data-table';
import {
  LEGACY_SIGNAL_RULE_NAME_FIELD_NAME,
  SIGNAL_RULE_NAME_FIELD_NAME,
} from '../../../timelines/components/timeline/body/renderers/constants';
import { getFlyoutTypeForField } from './build_flyout_content';

// Helper function to check if the field has a flyout link
export const isFlyoutLink = ({
  field,
  ruleId,
  scopeId,
}: {
  field: string;
  ruleId?: string;
  scopeId: string;
}) => {
  // don't show link for rule name if rule id is not provided or if isRulePreview is true
  if (field === SIGNAL_RULE_NAME_FIELD_NAME || field === LEGACY_SIGNAL_RULE_NAME_FIELD_NAME) {
    return !!ruleId && scopeId !== TableId.rulePreview;
  }
  return isFlyoutLinkField(field);
};

/**
 * Returns true when the field can open a flyout, regardless of the rule id or scope.
 */
export const isFlyoutLinkField = (field: string): boolean =>
  getFlyoutTypeForField(field) !== undefined;
