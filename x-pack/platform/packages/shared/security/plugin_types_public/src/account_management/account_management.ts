/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactElement } from 'react';

/** A block of user settings rendered on `/security/account`. */
export interface AccountManagementSection {
  /** Stable id. Registering the same id twice throws. */
  id: string;
  /** Lower numbers render first. Defaults to 0. */
  order?: number;
  /** Renders the section. Return null to hide it. */
  render: () => ReactElement | null;
}

/** Setup contract for contributing to the user settings page. */
export interface AccountManagementSetup {
  registerSection: (section: AccountManagementSection) => void;
}
