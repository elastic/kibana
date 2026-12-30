/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { AzureAks } from './azure_aks';

describeInputFormats(AzureAks, [
  {
    field: 'clusterName',
    accepts: ['a', 'my-cluster_01'],
    rejects: ['-cluster', 'my cluster'],
  },
  {
    field: 'nodePoolName',
    accepts: ['nodepool1'],
    rejects: ['NodePool', 'pool-1', 'abcdefghijklm'],
  },
]);
