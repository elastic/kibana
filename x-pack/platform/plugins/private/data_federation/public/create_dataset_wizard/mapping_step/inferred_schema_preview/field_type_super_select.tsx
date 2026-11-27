/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useMemo } from 'react';
import type { EuiSuperSelectProps } from '@elastic/eui';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiSuperSelect } from '@elastic/eui';
import { FieldIcon } from '@kbn/react-field';
import { i18n } from '@kbn/i18n';

import { INFERRED_FIELD_TYPE_OPTIONS, formatInferredFieldTypeLabel } from './inferred_field_type_options';
import { normalizeFieldTypeForIcon } from './field_type_icon_type';

export const FieldTypeSuperSelect: FunctionComponent<
  Omit<EuiSuperSelectProps<string>, 'options' | 'onChange'> & {
    inferredType: string;
    onChange: (nextType: string) => void;
  }
> = ({ inferredType, onChange, valueOfSelected, ...props }) => {
  const options = useMemo(() => {
    return INFERRED_FIELD_TYPE_OPTIONS.map((type) => {
      const isAutoDetected =
        type === valueOfSelected && type === inferredType && valueOfSelected === inferredType;

      return {
        value: type,
        inputDisplay: (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <FieldIcon type={normalizeFieldTypeForIcon(type)} label={formatInferredFieldTypeLabel(type)} title="" />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>{formatInferredFieldTypeLabel(type)}</EuiFlexItem>
            {isAutoDetected ? (
              <EuiFlexItem grow={false}>
                <EuiBadge color="hollow">
                  {i18n.translate(
                    'xpack.dataFederation.inferredSchemaPreview.autoDetectedBadge',
                    { defaultMessage: 'auto-detected' }
                  )}
                </EuiBadge>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
        ),
        dropdownDisplay: (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <FieldIcon type={normalizeFieldTypeForIcon(type)} label={formatInferredFieldTypeLabel(type)} title="" />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>{formatInferredFieldTypeLabel(type)}</EuiFlexItem>
          </EuiFlexGroup>
        ),
      };
    });
  }, [inferredType, valueOfSelected]);

  return (
    <EuiSuperSelect
      {...props}
      valueOfSelected={valueOfSelected}
      options={options}
      onChange={onChange}
    />
  );
};
