/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { EasyVistaServiceManager } from './easyvista_service_manager';

describeInputFormats(EasyVistaServiceManager, [
  {
    field: 'ticketNumber',
    accepts: ['I161019_000003', 'S161123_000034', '000002'],
    rejects: ['', '..', 'I161019/000003'],
  },
  ...['catalogGuid', 'statusGuid'].map((field) => ({
    field,
    accepts: ['DC97DD1D-0F35-4153-B0E1-0F2E0155365D', '{6E554FC1-1A5D-47E4-B303-CD98A8767AEC}'],
    rejects: ['closed', '46'],
  })),
  {
    field: 'sort',
    accepts: ['submit_date_ut desc', 'recipient.last_name asc,submit_date_ut desc', 'rfc_number'],
    rejects: ['submit_date_ut+desc'],
  },
  {
    field: 'text',
    accepts: ['VPN & Wi-Fi', "Demande d'accès"],
    rejects: ['', 'a"b'],
  },
]);
