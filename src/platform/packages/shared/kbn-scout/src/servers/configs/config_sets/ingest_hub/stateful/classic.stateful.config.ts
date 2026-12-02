/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { defaultConfig } from '../../default/stateful/base.config';

/**
 * Scout server configuration for the Ingest Hub suites in
 * `x-pack/platform/plugins/shared/fleet/test/scout_ingest_hub`.
 *
 * Scout reads a `scout_<name>` test directory as a request for the `<name>` config set, so this
 * set has to exist. The suites need no extra server arguments.
 */
export const servers: ScoutServerConfig = defaultConfig;
