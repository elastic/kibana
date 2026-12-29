/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { AwsLambdaConnector } from './aws_lambda';

describeInputFormats(AwsLambdaConnector, [
  {
    field: 'functionName',
    accepts: [
      'my-function',
      'my-function:prod',
      'arn:aws:lambda:us-east-1:123456789012:function:my-function',
    ],
    rejects: ['my function'],
  },
  {
    field: 'qualifier',
    accepts: ['$LATEST', '1', 'prod'],
    rejects: ['prod/1'],
  },
]);
