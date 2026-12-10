/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { REASON_IDS } from '@kbn/data-plugin/common';

interface MissingFieldError {
  id: 'missingField';
  meta: { fieldList: string[] };
}

interface MissingOperationError {
  id: 'missingOperation';
  meta: { operationLength: number; operationsList: string };
}

interface MissingParameterError {
  id: 'missingParameter';
  meta: { operation: string; params: string };
}

interface WrongTypeParameterError {
  id: 'wrongTypeParameter';
  meta: { operation: string; params: string };
}

interface WrongTypeArgumentError {
  id: 'wrongTypeArgument';
  meta: { operation: string; name: string; type: string; expectedType: string };
}

interface WrongFirstArgument {
  id: 'wrongFirstArgument';
  meta: { operation: string; type: string; argument: string | number };
}

interface CannotAcceptParameterError {
  id: 'cannotAcceptParameter';
  meta: { operation: string };
}

interface ShouldNotHaveFieldError {
  id: 'shouldNotHaveField';
  meta: { operation: string };
}

interface TooManyArgumentsError {
  id: 'tooManyArguments';
  meta: { operation: string };
}

interface FieldWithNoOperationError {
  id: 'fieldWithNoOperation';
  meta: { field: string };
}

interface FailedParsingError {
  id: 'failedParsing';
  meta: { expression: string };
}

interface DuplicateArgumentError {
  id: 'duplicateArgument';
  meta: { operation: string; params: string };
}

interface MissingMathArgumentError {
  id: 'missingMathArgument';
  meta: { operation: string; count: number; params: string };
}

interface TooManyQueriesError {
  id: 'tooManyQueries';
  meta?: {};
}

interface TooManyFirstArgumentsError {
  id: 'tooManyFirstArguments';
  meta: {
    operation: string;
    type: string;
    text: string;
    supported?: number;
  };
}

interface WrongArgumentError {
  id: 'wrongArgument';
  meta: { operation: string; text: string; type: string };
}

interface WrongReturnedTypeError {
  id: 'wrongReturnedType';
  meta: { text: string };
}

interface FiltersTypeConflictError {
  id: 'filtersTypeConflict';
  meta: { operation: string; outerType: string; innerType: string };
}

interface UseAlternativeFunctionError {
  id: 'useAlternativeFunction';
  meta: {
    operation: string;
    params: string;
    alternativeFn: string;
  };
}

export interface InvalidQueryError {
  id: 'invalidQuery';
  meta: {
    language: 'kql' | 'lucene';
  };
}

interface MissingTimerangeError {
  id: typeof REASON_IDS.missingTimerange;
  meta?: {};
}

interface InvalidDateError {
  id: typeof REASON_IDS.invalidDate;
  meta?: {};
}

interface ShiftAfterTimeRangeError {
  id: typeof REASON_IDS.shiftAfterTimeRange;
  meta?: {};
}

interface NotAbsoluteTimeShiftError {
  id: typeof REASON_IDS.notAbsoluteTimeShift;
  meta?: {};
}

interface InvalidTimeShift {
  id: 'invalidTimeShift';
  meta?: {};
}

interface InvalidReducedTimeRange {
  id: 'invalidReducedTimeRange';
  meta?: {};
}

export type ValidationErrors =
  | MissingFieldError
  | MissingOperationError
  | MissingParameterError
  | WrongTypeParameterError
  | WrongTypeArgumentError
  | WrongFirstArgument
  | CannotAcceptParameterError
  | ShouldNotHaveFieldError
  | TooManyArgumentsError
  | FieldWithNoOperationError
  | FailedParsingError
  | DuplicateArgumentError
  | MissingMathArgumentError
  | TooManyQueriesError
  | TooManyFirstArgumentsError
  | WrongArgumentError
  | WrongReturnedTypeError
  | FiltersTypeConflictError
  | UseAlternativeFunctionError
  | InvalidQueryError
  | MissingTimerangeError
  | InvalidDateError
  | ShiftAfterTimeRangeError
  | NotAbsoluteTimeShiftError
  | InvalidTimeShift
  | InvalidReducedTimeRange;
