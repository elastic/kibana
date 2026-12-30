/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Snowflake } from './snowflake';

describeInputFormats(Snowflake, [
  ...['database', 'schema', 'warehouse', 'role'].map((field) => ({
    field,
    accepts: ['PROD_DB', 'prod_db', '"my-db"', '"say ""hi"""'],
    rejects: ['my-db', '"my-db" extra'],
  })),
  ...['like', 'startsWith', 'fromName'].map((field) => ({
    field,
    accepts: ['CUST%', '%_LOG', 'Sales 2025'],
    rejects: [],
  })),
]);
