/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Box } from './box';

describeInputFormats(Box, [
  ...[
    { field: 'folderId', actions: ['searchFilesKeyword', 'listFolderContent', 'getFolderDetails'] },
    { field: 'fileId', actions: ['getFileDetails', 'getComments'] },
  ].map(({ field, actions }) => ({
    field,
    actions,
    accepts: ['0', '123456789'],
    rejects: ['', 'abc'],
  })),
]);
