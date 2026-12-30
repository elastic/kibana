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

/**
 * How long a skip stands. After this the report counts as unhunted again and the gate decides
 * afresh, so logs onboarded since then are noticed without a manual run. A skipped report that is
 * older than the sweep's lookback is not picked up either way.
 */
export const TECHNOLOGY_GATE_SKIP_TTL_DAYS = 7;

/** The ISO time before which a skip has expired, compared as text by the evidence script. */
export const technologyGateSkipExpiredBefore = (now: number = Date.now()): string =>
  new Date(now - TECHNOLOGY_GATE_SKIP_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
