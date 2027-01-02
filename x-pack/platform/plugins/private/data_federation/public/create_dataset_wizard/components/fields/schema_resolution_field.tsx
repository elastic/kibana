/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButtonEmpty,
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIconTip,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { DEFAULT_SCHEMA_RESOLUTION } from '../../create_dataset_form_state';
import { createDatasetWizardStrings } from '../../create_dataset_wizard_i18n';
import { useComboBoxSelectionValidity } from '../combo_box_selection_validity';
import { SchemaResolutionSelect } from './schema_resolution_select';

export interface SchemaResolutionFieldProps {
  isDisabled?: boolean;
  /** Size of the button that expands the field; defaults to the compact size used inside cards. */
  buttonSize?: 'xs' | 's';
  /** Color of the button that expands the field; defaults to the primary link color. */
  buttonColor?: 'primary' | 'text';
}

export const SchemaResolutionField = React.memo(
  ({ isDisabled, buttonSize = 'xs', buttonColor = 'primary' }: SchemaResolutionFieldProps) => {
    const {
      field: schemaResolutionField,
      fieldState: schemaResolutionState,
      onChange: onSchemaResolutionChange,
      reset: resetSchemaResolutionValidity,
    } = useComboBoxSelectionValidity({
      name: 'settings.schema_resolution',
      flag: 'schemaResolutionIsValid',
      // The combo box is disabled outside infer schema mode, where typed text cannot be corrected.
      isEnforced: ({ mappings }) => mappings.dynamic,
    });

    const [isOpen, setIsOpen] = useState(false);

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
          // Satisfy a11y linting for non-interactive wrappers with click handlers.
          // Also prevent Enter/Space key events from bubbling up to the parent card.
          if (e.key === 'Enter' || e.key === ' ') {
            e.stopPropagation();
          }
        }}
      >
        <EuiSpacer size="m" />
        <EuiButtonEmpty
          size={buttonSize}
          color={buttonColor}
          flush="left"
          iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
          iconSide="right"
          onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
            e.stopPropagation();
            // Collapsing unmounts the combo box, discarding any typed text.
            if (isOpen) resetSchemaResolutionValidity();
            setIsOpen(!isOpen);
          }}
          data-test-subj="createDatasetWizardSchemaResolutionToggle"
        >
          {createDatasetWizardStrings.configureSchemaResolutionOptional}
        </EuiButtonEmpty>

        {isOpen ? (
          <>
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem>
                <EuiFormRow
                  fullWidth
                  isInvalid={Boolean(schemaResolutionState.error)}
                  error={schemaResolutionState.error?.message}
                >
                  <SchemaResolutionSelect
                    value={schemaResolutionField.value}
                    onChange={onSchemaResolutionChange}
                    onBlur={schemaResolutionField.onBlur}
                    isInvalid={Boolean(schemaResolutionState.error)}
                    isDisabled={isDisabled}
                  />
                </EuiFormRow>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiIconTip
                  content={createDatasetWizardStrings.settingsSchemaResolutionHelp}
                  aria-label={createDatasetWizardStrings.additionalSettingsInfoIconAriaLabel}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="xs" />
            <EuiText size="xs" color="subdued">
              <EuiCode>{DEFAULT_SCHEMA_RESOLUTION}</EuiCode>{' '}
              {createDatasetWizardStrings.settingsSchemaResolutionInfo}
            </EuiText>
          </>
        ) : null}
      </div>
    );
  }
);

SchemaResolutionField.displayName = 'SchemaResolutionField';
