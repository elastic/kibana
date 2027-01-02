/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent, ReactNode } from 'react';
import React from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

export interface IntegratedInferredFieldCardProps {
  name: string;
  typeLabel: string;
  isMapDisabled?: boolean;
  /** Maps the field as inferred, without opening the form. */
  onConfirmAndMap: () => void;
  /** Opens the field mapping form so the definition can be edited before mapping. */
  onEditAndMap: () => void;
  /** When provided (e.g. the field mapping form), replaces the read-only row content. */
  children?: ReactNode;
}

/**
 * Dotted-outline card shown in the same list as mapped fields for a field that is only inferred.
 * Clicking "Edit & map" is expected to swap the card content for the same form used by "Add field".
 */
export const IntegratedInferredFieldCard: FunctionComponent<IntegratedInferredFieldCardProps> = ({
  name,
  typeLabel,
  isMapDisabled = false,
  onConfirmAndMap,
  onEditAndMap,
  children,
}) => {
  const { euiTheme } = useEuiTheme();

  // EuiPanel has no dashed variant, so the dotted outline is the only custom styling.
  const dashedOutlineStyles = css`
    border: ${euiTheme.border.width.thin} dashed ${euiTheme.colors.borderBaseProminent};
  `;

  // The form variant is identical to the "Add field" form container.
  if (children) {
    return (
      <EuiPanel
        paddingSize="m"
        color="subdued"
        hasBorder={false}
        data-test-subj="dataFederationInferredFieldForm"
      >
        {children}
      </EuiPanel>
    );
  }

  return (
    <EuiPanel
      paddingSize="s"
      color="plain"
      hasShadow={false}
      hasBorder={false}
      css={dashedOutlineStyles}
      data-test-subj="dataFederationInferredFieldCard"
    >
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
        <EuiFlexItem>
          <EuiText size="s" color="subdued">
            {name}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem>
          <div style={{ width: 'fit-content' }}>
            <EuiBadge color="hollow">{typeLabel}</EuiBadge>
          </div>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType="pencil"
                isDisabled={isMapDisabled}
                onClick={onEditAndMap}
                aria-label={i18n.translate(
                  'xpack.dataFederation.inferredSchemaPreview.integrated.editAndMapAriaLabel',
                  {
                    defaultMessage: 'Edit and map field {fieldName}',
                    values: { fieldName: name },
                  }
                )}
                data-test-subj={`dataFederationInferredFieldMap-${name}`}
              >
                {i18n.translate(
                  'xpack.dataFederation.inferredSchemaPreview.integrated.editAndMapButton',
                  { defaultMessage: 'Edit & map' }
                )}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType="check"
                isDisabled={isMapDisabled}
                onClick={onConfirmAndMap}
                aria-label={i18n.translate(
                  'xpack.dataFederation.inferredSchemaPreview.integrated.mapAsIsAriaLabel',
                  {
                    defaultMessage: 'Map field {fieldName} as is',
                    values: { fieldName: name },
                  }
                )}
                data-test-subj={`dataFederationInferredFieldMapAsIs-${name}`}
              >
                {i18n.translate(
                  'xpack.dataFederation.inferredSchemaPreview.integrated.mapAsIsButton',
                  { defaultMessage: 'Map as is' }
                )}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
