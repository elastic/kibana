/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Sha256 } from '@kbn/crypto-browser';
import type { MissingPrivileges } from '../../hooks/use_missing_privileges';

/** Keys local dismissals by the missing privileges without storing index names in the ID. */
export const getMissingPrivilegesHash = ({
  featurePrivileges,
  indexPrivileges,
}: MissingPrivileges): string =>
  new Sha256().update(JSON.stringify([featurePrivileges, indexPrivileges])).digest('hex');
