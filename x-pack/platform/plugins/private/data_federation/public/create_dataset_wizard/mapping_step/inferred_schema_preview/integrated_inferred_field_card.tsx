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

const MAP_ACTION_WIDTH = '56px';

export interface IntegratedInferredFieldCardProps {
  name: string;
  typeLabel: string;
  isMapDisabled?: boolean;
  onMap: () => void;
  /** When provided (e.g. the field mapping form), replaces the read-only row content. */
  children?: ReactNode;
}

/**
 * Dotted-outline card shown in the same list as mapped fields for a field that is only inferred.
 * Clicking "Map" is expected to swap the card content for the same form used by "Add field".
 */
export const IntegratedInferredFieldCard: FunctionComponent<IntegratedInferredFieldCardProps> = ({
  name,
  typeLabel,
  isMapDisabled = false,
  onMap,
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
        <EuiFlexItem
          grow={false}
          css={css`
            width: ${MAP_ACTION_WIDTH};
            align-items: flex-end;
          `}
        >
          <EuiButtonEmpty
            size="xs"
            isDisabled={isMapDisabled}
            onClick={onMap}
            aria-label={i18n.translate(
              'xpack.dataFederation.inferredSchemaPreview.integrated.mapFieldAriaLabel',
              {
                defaultMessage: 'Map field {fieldName}',
                values: { fieldName: name },
              }
            )}
            data-test-subj={`dataFederationInferredFieldMap-${name}`}
          >
            {i18n.translate('xpack.dataFederation.inferredSchemaPreview.integrated.mapButton', {
              defaultMessage: 'Map',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
