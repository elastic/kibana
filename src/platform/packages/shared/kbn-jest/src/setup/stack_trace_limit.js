/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Jest's environments set Error.stackTraceLimit to 100 in the test context, and every error stack
// that is read gets mapped back through source maps frame by frame. Node's default of 10 frames
// keeps failures readable for a fraction of that cost.
Error.stackTraceLimit = 10;
