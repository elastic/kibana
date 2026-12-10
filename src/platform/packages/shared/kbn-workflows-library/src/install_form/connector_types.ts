/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { InstallFormField } from '../types/install_form';

/** Connector types of every connector field in an install form, required or optional, once each. */
export const getInstallFormConnectorTypes = (form: readonly InstallFormField[]): string[] => [
  ...new Set(
    form.flatMap((field) => (field.inputType === 'connector' ? [field.connectorType] : []))
  ),
];
