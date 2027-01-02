/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { WithSecureElements } from './withsecure_elements';

describeInputFormats(WithSecureElements, [
  ...['incidentId', 'organizationId', 'deviceId', 'actionId'].map((field) => ({
    field,
    accepts: ['2c902c73-e2a6-40fd-9532-257ee102e1c1', '1a27fcc0-cb4c-337f-94a5-687dcbcb9fa7'],
    rejects: ['3599-4F9929A4', 'DESKTOP-1', ''],
  })),
  ...['createdAfter', 'createdBefore', 'updatedAfter', 'updatedBefore'].map((field) => ({
    field,
    accepts: ['2026-01-31T09:00:00Z', '2026-01-31T09:00:00.123+01:00'],
    rejects: ['2026-01-31T09:00:00', '2026-01-31'],
  })),
]);
