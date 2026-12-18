/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiToolTip } from '@elastic/eui';
import { FieldIcon, getFieldTypeName } from '@kbn/field-utils';

export interface FieldTypeTokenProps {
  /** Icon type returned by `getFieldIconType`. */
  type: string;
}

/**
 * Field type token that shows the field type label in a tooltip, like the column tokens of the
 * data grid's table view.
 */
export const FieldTypeToken = ({ type }: FieldTypeTokenProps) => (
  <EuiToolTip content={getFieldTypeName(type)} disableScreenReaderOutput>
    {/* The empty title keeps the browser's native tooltip from showing next to the EUI one. */}
    <FieldIcon type={type} title="" />
  </EuiToolTip>
);
