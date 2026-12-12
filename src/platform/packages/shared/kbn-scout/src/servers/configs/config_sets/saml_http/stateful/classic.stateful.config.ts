/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { samlConfig } from '../../saml/stateful/base.config';

/**
 * The `saml` servers over plain HTTP. The `saml` set runs over TLS with HTTP/2, so this one keeps the
 * HTTP-only behavior covered, such as the cookie attributes that follow the protocol.
 */
export const servers: ScoutServerConfig = samlConfig;
