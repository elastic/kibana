/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The ES|QL type of a column that holds no value (`EVAL x = NULL`). The rule treats it as a column that the query does not output. */
export const NULL_COLUMN_TYPE = 'null';

/** A column that the query of a rule returns, offered as a suggestion for the field of an entry that applies to the ES|QL output columns. */
export interface EsqlOutputColumnOption {
  name: string;
  /** The ES|QL type of the column. */
  type?: string;
  /** The column has a type on which an exception can be tested. A column that is not supported is listed and can be selected, and the form warns about it. */
  supported: boolean;
}
