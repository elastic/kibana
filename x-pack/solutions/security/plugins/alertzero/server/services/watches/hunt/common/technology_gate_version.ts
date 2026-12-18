/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The version of the technology gate's decision. A report the gate skipped carries the version
 * that skipped it, and a skip from an older version counts as unhunted, so a fix to the gate takes
 * effect with one bump here: customers and serverless cannot edit the hidden reports index.
 */
export const CURRENT_TECHNOLOGY_GATE_VERSION = 1;
