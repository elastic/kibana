/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useMemo } from 'react';
import type { EuiSuperSelectProps } from '@elastic/eui';
import { EuiFlexGroup, EuiFlexItem, EuiSuperSelect } from '@elastic/eui';
import { FieldIcon } from '@kbn/react-field';

import { INFERRED_FIELD_TYPE_OPTIONS, formatInferredFieldTypeLabel } from './inferred_field_type_options';
import { normalizeFieldTypeForIcon } from './field_type_icon_type';

export const FieldTypeSuperSelect: FunctionComponent<
  Omit<EuiSuperSelectProps<string>, 'options' | 'onChange'> & {
    inferredType: string;
    onChange: (nextType: string) => void;
  }
> = ({ inferredType, onChange, valueOfSelected, ...props }) => {
  const options = useMemo(() => {
    return INFERRED_FIELD_TYPE_OPTIONS.map((type) => ({
      value: type,
      inputDisplay: (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <FieldIcon type={normalizeFieldTypeForIcon(type)} label={formatInferredFieldTypeLabel(type)} title="" />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>{formatInferredFieldTypeLabel(type)}</EuiFlexItem>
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
    }));
  }, []);

  return (
    <EuiSuperSelect
      {...props}
      compressed
      popoverProps={{ anchorPosition: 'downLeft', panelMinWidth: 200 }}
      valueOfSelected={valueOfSelected}
      options={options}
      onChange={onChange}
    />
  );
};
