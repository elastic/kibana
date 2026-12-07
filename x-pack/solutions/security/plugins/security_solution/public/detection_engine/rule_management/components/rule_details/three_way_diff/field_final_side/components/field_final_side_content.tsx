/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonEmpty, EuiFlexGroup } from '@elastic/eui';
import { KibanaSectionErrorBoundary } from '@kbn/shared-ux-error-boundary';

import { utility_types_assertUnreachable as assertUnreachable } from '@kbn/security-solution-detection-common';
import { FieldFinalReadOnly } from '../../final_readonly';
import { FieldFinalEdit } from '../../final_edit';
import {
  FieldFinalSideMode,
  useFieldUpgradeContext,
} from '../../rule_upgrade/field_upgrade_context';
import { useFieldEditFormContext } from '../context/field_edit_form_context';
import * as i18n from './translations';

export function FieldFinalSideContent(): JSX.Element {
  const { rightSideMode, setEditMode, setReadOnlyMode } = useFieldUpgradeContext();
  const { form } = useFieldEditFormContext();

  switch (rightSideMode) {
    case FieldFinalSideMode.Readonly:
      return (
        <>
          <EuiFlexGroup justifyContent="flexEnd">
            <EuiButtonEmpty
              iconType="pencil"
              onClick={setEditMode}
              data-test-subj="prebuilt-rule-upgrade-flyout-field-edit"
            >
              {i18n.EDIT}
            </EuiButtonEmpty>
          </EuiFlexGroup>
          <KibanaSectionErrorBoundary
            key="rule-field-readonly-view"
            sectionName={i18n.READONLY_MODE}
          >
            <FieldFinalReadOnly />
          </KibanaSectionErrorBoundary>
        </>
      );
    case FieldFinalSideMode.Edit:
      return (
        <>
          <EuiFlexGroup justifyContent="flexEnd">
            <EuiButtonEmpty
              iconType="cross"
              onClick={setReadOnlyMode}
              isDisabled={form?.isSubmitting}
              data-test-subj="prebuilt-rule-upgrade-flyout-field-cancel"
            >
              {i18n.CANCEL}
            </EuiButtonEmpty>
          </EuiFlexGroup>
          <KibanaSectionErrorBoundary key="rule-field-editing-view" sectionName={i18n.EDIT_MODE}>
            <FieldFinalEdit />
          </KibanaSectionErrorBoundary>
        </>
      );
    default:
      return assertUnreachable(rightSideMode);
  }
}
