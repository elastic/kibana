/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Opencti } from './opencti';

// OpenCTI takes an object's internal id (a UUID) or its STIX id; values seen on OpenCTI 7.261210.0.
describeInputFormats(Opencti, [
  ...['id', 'entityId', 'createdBy'].map((field) => ({
    field,
    accepts: [
      '33e85bd2-14e5-4441-8156-a2b13a617b6e',
      'indicator--5c8199b1-1d87-5581-8529-00573648bf17',
      'ipv4-addr--7413ddce-a9e8-55d7-b915-129c50abc215',
    ],
    rejects: ['203.0.113.7', 'kibana-test', ''],
  })),
  {
    field: 'labelId',
    accepts: [
      'e2fb54f4-b94f-4108-8910-5c83d0f82c4f',
      'label--3f42fe71-d9ec-5e63-a791-7d206963bed3',
    ],
    rejects: ['kibana-test', 'indicator--5c8199b1-1d87-5581-8529-00573648bf17'],
  },
  {
    field: 'ids',
    accepts: [
      ['33e85bd2-14e5-4441-8156-a2b13a617b6e', 'indicator--5c8199b1-1d87-5581-8529-00573648bf17'],
      ['file--50e7f8e7-c324-536e-a240-a1a5f0913d5d'],
    ],
    rejects: [['203.0.113.7'], ['kibana-test']],
  },
  {
    field: 'labelIds',
    accepts: [
      ['e2fb54f4-b94f-4108-8910-5c83d0f82c4f', 'label--3f42fe71-d9ec-5e63-a791-7d206963bed3'],
    ],
    rejects: [['kibana-test'], ['indicator--5c8199b1-1d87-5581-8529-00573648bf17']],
  },
  {
    field: 'markingIds',
    accepts: [
      [
        'd7747e20-d449-417c-bcb6-648cff8841ce',
        'marking-definition--34098fce-860f-48ae-8e50-ebd3cc5e41da',
      ],
    ],
    rejects: [['TLP:GREEN'], ['label--3f42fe71-d9ec-5e63-a791-7d206963bed3']],
  },
  {
    field: 'hash',
    accepts: [
      'e3913063f1ca6e0c321ed6c7ce906949',
      '5708078044029788AC128A0DA604860EB498087F4A1289101159805FC996393F',
    ],
    rejects: ['sha256:5708078044029788', 'not a hash'],
  },
]);
