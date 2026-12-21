/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { FunctionDefinitionTypes, type FunctionDefinition } from '../types';
import { getFunctionSuggestion } from './functions';

describe('getFunctionSuggestion', () => {
  it('separates the preview and license labels with a space', () => {
    const fn: FunctionDefinition = {
      type: FunctionDefinitionTypes.SCALAR,
      name: 'labelled_fn',
      description: 'Does things',
      preview: true,
      license: 'platinum',
      locationsAvailable: [],
      signatures: [{ params: [], returnType: 'keyword' }],
    };

    const { documentation } = getFunctionSuggestion(fn);

    expect(documentation).toEqual({
      value: expect.stringContaining('**[Technical Preview]** **[platinum]** Does things'),
    });
  });
});
