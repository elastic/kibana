/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { AwsCloudwatch } from './aws_cloudwatch';

describeInputFormats(AwsCloudwatch, [
  {
    field: 'namespace',
    accepts: ['AWS/EC2', 'MyApp'],
    rejects: [':MyApp'],
  },
  {
    field: 'logGroupName',
    accepts: ['/aws/lambda/my-function', 'app#prod.logs'],
    rejects: ['my group'],
  },
  {
    field: 'logGroupNamePattern',
    accepts: ['lambda', 'prod-'],
    rejects: ['my group'],
  },
]);
