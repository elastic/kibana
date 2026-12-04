/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { monaco, type MonacoMessage } from '@kbn/code-editor';
import { uniqBy } from 'lodash';

/**
 * Quotes can be used as separators for multiple warnings unless
 * they are escaped with backslashes. This regexp will match any
 * quoted string that is not escaped.
 *
 * The warning comes from ES and a user can't change it.
 * This function is used to parse the warning message and format it
 * so it can be displayed in the editor.
 **/
const quotedWarningMessageRegexp = /"([^"\\]|\\.)*"/g;
const maxWarningLength = 1000;

export const parseWarning = (warning: string): MonacoMessage[] => {
  // we limit the length to reduce ReDoS risks
  const truncatedWarning = warning.substring(0, maxWarningLength);
  const matches = truncatedWarning.match(quotedWarningMessageRegexp);
  if (matches) {
    return matches.map((message) => {
      // replaces the quotes only if they are not escaped,
      let warningMessage = message.replace(/(?<!\\)"|\\/g, '');
      let startColumn = 1;
      let startLineNumber = 1;
      // initialize the length to 10 in case no error word found
      let errorLength = 10;
      // if there's line number encoded in the message use it as new positioning
      // and replace the actual message without it
      if (/Line (\d+):(\d+):/.test(warningMessage)) {
        const [encodedLine, encodedColumn, innerMessage, ...additionalParts] =
          warningMessage.split(':');
        const additionalInfoMessage =
          additionalParts.length > 0 ? additionalParts.join(':') : undefined;
        // sometimes the warning comes to the format java.lang.IllegalArgumentException: warning message
        warningMessage = additionalInfoMessage ?? innerMessage;
        if (!Number.isNaN(Number(encodedColumn))) {
          startColumn = Number(encodedColumn);
          startLineNumber = Number(encodedLine.replace('Line ', ''));
        }
        const openingSquareBracketIndex = warningMessage.indexOf('[');
        if (openingSquareBracketIndex !== -1) {
          const closingSquareBracketIndex = warningMessage.indexOf(']', openingSquareBracketIndex);
          if (closingSquareBracketIndex !== -1) {
            errorLength = closingSquareBracketIndex - openingSquareBracketIndex - 1;
          }
        }
      }

      return {
        message: warningMessage.trimStart(),
        startColumn,
        startLineNumber,
        endColumn: startColumn + errorLength - 1,
        endLineNumber: startLineNumber,
        severity: monaco.MarkerSeverity.Warning,
        code: 'warningFromES',
      };
    });
  }
  // unknown warning message
  return [
    {
      message: warning,
      startColumn: 1,
      startLineNumber: 1,
      endColumn: 10,
      endLineNumber: 1,
      severity: monaco.MarkerSeverity.Warning,
      code: 'unknown',
    },
  ];
};

const ES_PROBLEM_MARKER_REGEX = /line (\d+):(\d+):/g;

export const parseErrors = (errors: Error[]): MonacoMessage[] => {
  return errors.flatMap((error): MonacoMessage[] => {
    const errorMessage = typeof error.message === 'string' ? error.message : String(error.message);
    try {
      if (
        // Found while testing random commands (as inlinestats)
        !errorMessage.includes('esql_illegal_argument_exception') &&
        errorMessage.includes('line')
      ) {
        const markers: Array<{ line: number; column: number; end: number; start: number }> = [];
        for (const match of errorMessage.matchAll(ES_PROBLEM_MARKER_REGEX)) {
          markers.push({
            line: Number(match[1]),
            column: Number(match[2]),
            start: match.index ?? 0,
            end: (match.index ?? 0) + match[0].length,
          });
        }

        if (markers.length > 0) {
          return markers.map((marker, i) => {
            const messageEnd = i + 1 < markers.length ? markers[i + 1].start : errorMessage.length;
            const message = errorMessage.slice(marker.end, messageEnd).replace(/\s+$/, '');
            const bracketed = message.match(/\[([^\]]*)\]/);
            const errorLength = bracketed ? bracketed[1].length : 10;
            return {
              message,
              startColumn: marker.column,
              startLineNumber: marker.line,
              endColumn: marker.column + errorLength + 1,
              endLineNumber: marker.line,
              severity: monaco.MarkerSeverity.Error,
              code: 'errorFromES',
            };
          });
        }
      }

      if (errorMessage.includes('expression was aborted')) {
        return [
          {
            message: i18n.translate('esqlEditor.query.aborted', {
              defaultMessage: 'Request was aborted',
            }),
            startColumn: 1,
            startLineNumber: 1,
            endColumn: 10,
            endLineNumber: 1,
            severity: monaco.MarkerSeverity.Warning,
            code: 'abortedRequest',
          },
        ];
      }

      return [
        {
          message: errorMessage,
          startColumn: 1,
          startLineNumber: 1,
          endColumn: 10,
          endLineNumber: 1,
          severity: monaco.MarkerSeverity.Error,
          code: 'unknownError',
        },
      ];
    } catch (e) {
      return [
        {
          message: errorMessage,
          startColumn: 1,
          startLineNumber: 1,
          endColumn: 10,
          endLineNumber: 1,
          severity: monaco.MarkerSeverity.Error,
          code: 'unknownError',
        },
      ];
    }
  });
};

export const filterDataErrors = (errors: (MonacoMessage & { code: string })[]): MonacoMessage[] => {
  return errors.filter((error) => {
    return !['unknownIndex', 'unknownColumn', 'unmappedColumnWarning'].includes(error.code);
  });
};

/**
 * Filters warning messages that overlap with error messages ranges.
 */
export const filterOutWarningsOverlappingWithErrors = (
  errors: MonacoMessage[],
  warnings: MonacoMessage[]
): MonacoMessage[] => {
  const hasOverlap = (warning: MonacoMessage) => {
    return errors.some((error) => {
      const isOverlappingLine =
        warning.startLineNumber <= error.endLineNumber &&
        warning.endLineNumber >= error.startLineNumber;
      const isOverlappingColumn =
        warning.startColumn <= error.endColumn && warning.endColumn >= error.startColumn;

      return isOverlappingLine && isOverlappingColumn;
    });
  };

  return warnings.filter((warning) => !hasOverlap(warning));
};

export const filterDuplicatedWarnings = (
  warnings: (MonacoMessage & { code: string })[]
): MonacoMessage[] => {
  return uniqBy(warnings, (warning) => {
    return warning.message;
  });
};

export const NO_TIME_FIELD_WARNING_CODE = 'noTimeField';

/** Shown by the popover as code, after the message. */
export const NO_TIME_FIELD_EXAMPLE = '| WHERE <date_field> >= ?_tstart AND <date_field> < ?_tend';

/** The warning shown when the query has no time field, so the time picker does not add a filter. */
export const getNoTimeFieldWarning = (): MonacoMessage => ({
  message: i18n.translate('esqlEditor.query.noTimeFieldWarning', {
    defaultMessage:
      'No time field was detected for this data source, so the time picker does not add a time filter to this query. To make the time picker filter it, add a condition on a date field that uses the ?_tstart and ?_tend parameters, for example:',
  }),
  startColumn: 1,
  startLineNumber: 1,
  endColumn: 1,
  endLineNumber: 1,
  severity: monaco.MarkerSeverity.Warning,
  code: NO_TIME_FIELD_WARNING_CODE,
});
