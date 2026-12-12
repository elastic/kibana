/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { monaco } from '@kbn/code-editor';
import type { EsqlQueryDiagnostic } from '../../../../common/lib/esql_validation/validate_esql_query';
import { MarkerSeverity } from '../../../widgets/workflow_yaml_editor/lib/utils';

const SEVERITY = {
  error: MarkerSeverity.Error,
  warning: MarkerSeverity.Warning,
  info: MarkerSeverity.Info,
} as const;

/** The part of a Monaco text model that positions the markers. */
interface MarkerModel {
  getValueLength: () => number;
  getPositionAt: (offset: number) => { readonly lineNumber: number; readonly column: number };
}

/** Monaco markers for ES|QL diagnostics, whose offsets are relative to the text of `model`. */
export const esqlDiagnosticsToMarkers = (
  diagnostics: readonly EsqlQueryDiagnostic[],
  model: MarkerModel
): monaco.editor.IMarkerData[] => {
  const length = model.getValueLength();
  return diagnostics.map(({ start, end, message, severity }) => {
    const safeStart = Math.min(start, length);
    const safeEnd = Math.min(Math.max(end, safeStart + 1), length);
    const from = model.getPositionAt(safeStart);
    const to = model.getPositionAt(safeEnd);
    return {
      severity: SEVERITY[severity],
      message,
      source: 'esql',
      startLineNumber: from.lineNumber,
      startColumn: from.column,
      endLineNumber: to.lineNumber,
      endColumn: to.column,
    };
  });
};
