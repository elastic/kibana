/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect } from 'react';
import { isEqual } from 'lodash';
import type { ESQLEditorDeps, ESQLEditorProps } from '../types';

interface UseSyncEsqlVariablesParams {
  variablesService: NonNullable<ESQLEditorDeps['esql']>['variablesService'] | undefined;
  esqlVariables: ESQLEditorProps['esqlVariables'];
  controlsContext: ESQLEditorProps['controlsContext'];
}

/**
 * Keeps the variables service in step with the variables and controls support passed to the
 * editor, so that the latest variables and the "Create control" suggestion are always available.
 */
export const useSyncEsqlVariables = ({
  variablesService,
  esqlVariables,
  controlsContext,
}: UseSyncEsqlVariablesParams) => {
  useEffect(() => {
    const variables = variablesService?.esqlVariables;
    if (!isEqual(variables, esqlVariables)) {
      variablesService?.clearVariables();
      esqlVariables?.forEach((variable) => {
        variablesService?.addVariable(variable);
      });
    }
    // Enable or disable suggestions based on whether Create control suggestion is supported
    if (controlsContext?.supportsControls) {
      variablesService?.enableCreateControlSuggestion();
    } else {
      variablesService?.disableCreateControlSuggestion();
    }
  }, [variablesService, controlsContext, esqlVariables]);
};
