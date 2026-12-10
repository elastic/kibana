/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EdotSpan, EdotSpanDocument } from '../edot_shared/edot_span';

/**
 * The server span of a backend service that continued the trace of a browser request: the other
 * half of a distributed trace, written by an OpenTelemetry SDK on the server.
 */
export type EdotBackendSpanDocument = EdotSpanDocument<'Server', 'Unset' | 'Error'>;

export type EdotBackendSpan = EdotSpan<EdotBackendSpanDocument>;
