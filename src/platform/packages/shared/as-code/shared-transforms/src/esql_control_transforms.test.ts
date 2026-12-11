/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toAsCodeEsqlControl } from './esql_control_transforms';

describe('toAsCodeEsqlControl', () => {
  it('converts a pre 9.4 camelCase static values config', () => {
    expect(
      toAsCodeEsqlControl({
        controlType: 'STATIC_VALUES',
        availableOptions: ['api', 'web'],
        selectedOptions: ['api'],
        singleSelect: true,
        variableName: 'service',
        variableType: 'values',
        esqlQuery: '',
        title: 'Service',
      })
    ).toEqual({
      control_type: 'STATIC_VALUES',
      available_options: ['api', 'web'],
      selected_options: ['api'],
      single_select: true,
      variable_name: 'service',
      variable_type: 'values',
      title: 'Service',
    });
  });
});
