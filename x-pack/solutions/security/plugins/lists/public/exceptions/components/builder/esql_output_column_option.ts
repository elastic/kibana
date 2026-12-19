/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A column that the query of a rule returns, offered as a suggestion for the field of an entry that applies to the ES|QL output columns. */
export interface EsqlOutputColumnOption {
  name: string;
  /** The ES|QL type of the column. */
  type?: string;
  /** The column has a type on which an exception can be tested. A column that is not supported is listed and can be selected, and the form warns about it. */
  supported: boolean;
}
