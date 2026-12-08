/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DrilldownTransforms } from '@kbn/embeddable-plugin/common';
import { createEmbeddableSetupMock } from '@kbn/embeddable-plugin/server/mocks';
import { registerESQLControlTransforms } from './esql_control_transforms';

const getTransformOut = () => {
  const embeddable = createEmbeddableSetupMock();
  registerESQLControlTransforms(embeddable);

  const [, transformsSetup] = embeddable.registerEmbeddableServerDefinition.mock.calls[0];
  const { transformOut } = transformsSetup.getTransforms!({} as DrilldownTransforms);
  return transformOut!;
};

const getState = (overrides: Record<string, unknown>) => ({
  control_type: 'STATIC_VALUES',
  available_options: ['a', 'b'],
  selected_options: [],
  single_select: true,
  variable_name: 'myVariable',
  variable_type: 'values',
  ...overrides,
});

describe('ES|QL control transforms', () => {
  const transformOut = getTransformOut();
  const transform = (overrides: Record<string, unknown>) =>
    transformOut(getState(overrides), [], undefined, undefined);

  describe('transformOut', () => {
    it.each(['values', 'multi_values'])('keeps allow_any for a %s variable', (variableType) => {
      expect(transform({ allow_any: true, variable_type: variableType })).toMatchObject({
        allow_any: true,
        variable_type: variableType,
      });
    });

    it.each(['fields', 'functions', 'time_literal'])(
      'drops allow_any for a %s variable',
      (variableType) => {
        const state = transform({ allow_any: true, variable_type: variableType });
        expect(state).toMatchObject({ variable_type: variableType });
        expect('allow_any' in state).toBe(false);
      }
    );

    it('leaves allow_any out when it is not set or false', () => {
      expect('allow_any' in transform({})).toBe(false);
      expect('allow_any' in transform({ allow_any: false })).toBe(false);
    });
  });
});
