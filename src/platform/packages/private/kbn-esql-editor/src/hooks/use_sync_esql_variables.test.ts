/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import { ESQLVariableType, type ESQLControlVariable } from '@kbn/esql-types';
import { useSyncEsqlVariables } from './use_sync_esql_variables';

const hostVariable: ESQLControlVariable = {
  key: 'host',
  value: 'host.name',
  type: ESQLVariableType.FIELDS,
};
const statusVariable: ESQLControlVariable = {
  key: 'status',
  value: 200,
  type: ESQLVariableType.VALUES,
};

const createVariablesService = (esqlVariables: ESQLControlVariable[] = []) => ({
  esqlVariables,
  clearVariables: jest.fn(),
  addVariable: jest.fn(),
  enableCreateControlSuggestion: jest.fn(),
  disableCreateControlSuggestion: jest.fn(),
  isCreateControlSuggestionEnabled: false,
});

describe('useSyncEsqlVariables', () => {
  it('replaces the variables of the service when they differ', () => {
    const variablesService = createVariablesService([hostVariable]);

    renderHook(() =>
      useSyncEsqlVariables({
        variablesService,
        esqlVariables: [hostVariable, statusVariable],
        controlsContext: undefined,
      })
    );

    expect(variablesService.clearVariables).toHaveBeenCalledTimes(1);
    expect(variablesService.addVariable).toHaveBeenCalledTimes(2);
    expect(variablesService.addVariable).toHaveBeenNthCalledWith(1, hostVariable);
    expect(variablesService.addVariable).toHaveBeenNthCalledWith(2, statusVariable);
  });

  it('leaves the variables of the service alone when they are the same', () => {
    const variablesService = createVariablesService([hostVariable]);

    renderHook(() =>
      useSyncEsqlVariables({
        variablesService,
        esqlVariables: [{ ...hostVariable }],
        controlsContext: undefined,
      })
    );

    expect(variablesService.clearVariables).not.toHaveBeenCalled();
    expect(variablesService.addVariable).not.toHaveBeenCalled();
  });

  it('clears the variables of the service when the editor has none', () => {
    const variablesService = createVariablesService([hostVariable]);

    renderHook(() =>
      useSyncEsqlVariables({
        variablesService,
        esqlVariables: undefined,
        controlsContext: undefined,
      })
    );

    expect(variablesService.clearVariables).toHaveBeenCalledTimes(1);
    expect(variablesService.addVariable).not.toHaveBeenCalled();
  });

  it('enables the create control suggestion when controls are supported', () => {
    const variablesService = createVariablesService();

    renderHook(() =>
      useSyncEsqlVariables({
        variablesService,
        esqlVariables: [],
        controlsContext: {
          supportsControls: true,
          onSaveControl: jest.fn(),
          onCancelControl: jest.fn(),
        },
      })
    );

    expect(variablesService.enableCreateControlSuggestion).toHaveBeenCalledTimes(1);
    expect(variablesService.disableCreateControlSuggestion).not.toHaveBeenCalled();
  });

  it('disables the create control suggestion when controls are not supported', () => {
    const variablesService = createVariablesService();

    renderHook(() =>
      useSyncEsqlVariables({ variablesService, esqlVariables: [], controlsContext: undefined })
    );

    expect(variablesService.disableCreateControlSuggestion).toHaveBeenCalledTimes(1);
    expect(variablesService.enableCreateControlSuggestion).not.toHaveBeenCalled();
  });

  it('does nothing without a variables service', () => {
    expect(() =>
      renderHook(() =>
        useSyncEsqlVariables({
          variablesService: undefined,
          esqlVariables: [hostVariable],
          controlsContext: undefined,
        })
      )
    ).not.toThrow();
  });
});
