/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esqlDiagnosticsToMarkers } from './esql_query_markers';
import type { EsqlQueryDiagnostic } from '../../../../common/lib/esql_validation/validate_esql_query';
import { positionAt } from '../test_utils/fake_monaco_editor';

const modelOf = (text: string) => ({
  getValueLength: () => text.length,
  getPositionAt: (offset: number) => positionAt(text, offset),
});

const diagnostic = (overrides: Partial<EsqlQueryDiagnostic>): EsqlQueryDiagnostic => ({
  start: 0,
  end: 1,
  message: 'problem',
  code: 'code',
  ruleId: 'esqlDiagnostic',
  severity: 'error',
  ...overrides,
});

describe('esqlDiagnosticsToMarkers', () => {
  const text = 'FROM logs-*\n| WHERE';

  it('puts a marker on the lines and columns the offsets point at', () => {
    const [marker] = esqlDiagnosticsToMarkers(
      [diagnostic({ start: 14, end: 19, message: 'Unknown column' })],
      modelOf(text)
    );

    expect(marker).toMatchObject({
      message: 'Unknown column',
      startLineNumber: 2,
      startColumn: 3,
      endLineNumber: 2,
      endColumn: 8,
    });
  });

  it.each([
    ['error', 8],
    ['warning', 4],
    ['info', 2],
  ] as const)('marks a %s with severity %i', (severity, expected) => {
    const [marker] = esqlDiagnosticsToMarkers([diagnostic({ severity })], modelOf(text));

    expect(marker.severity).toBe(expected);
  });

  it('keeps a mark at the end of the text one character wide, inside the text', () => {
    const [marker] = esqlDiagnosticsToMarkers(
      [diagnostic({ start: text.length, end: text.length + 4 })],
      modelOf(text)
    );

    expect(marker.endLineNumber).toBe(2);
    expect(marker.endColumn).toBe(positionAt(text, text.length).column);
  });
});
