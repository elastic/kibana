/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getInstallFormConnectorTypes } from './connector_types';
import type { InstallFormField } from '../types/install_form';

describe('getInstallFormConnectorTypes', () => {
  it('returns the connector type of every connector field, required or optional, once each', () => {
    const form: InstallFormField[] = [
      { name: 'slack-connector', inputType: 'connector', connectorType: '.slack', required: true },
      { name: 'max-age', inputType: 'number', required: false },
      { name: 'cases-connector', inputType: 'connector', connectorType: '.cases', required: false },
      { name: 'other-slack', inputType: 'connector', connectorType: '.slack', required: false },
      { name: 'severity', inputType: 'select', options: [{ value: 'low', label: 'Low' }] },
    ];

    expect(getInstallFormConnectorTypes(form)).toEqual(['.slack', '.cases']);
  });

  it('returns no connector types for a form without connector fields', () => {
    expect(getInstallFormConnectorTypes([])).toEqual([]);
    expect(
      getInstallFormConnectorTypes([{ name: 'index', inputType: 'esIndex', required: true }])
    ).toEqual([]);
  });
});
