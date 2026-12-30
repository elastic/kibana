/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The code a rules API returns, with a 404, when a rule with the given
 * identifier does not exist. It lives beside the response schemas, rather than
 * only in the server's error catalog, because the browser recognizes it to tell
 * a genuinely missing rule apart from other 404s.
 */
export const RULE_NOT_FOUND_CODE = 'RULE_NOT_FOUND';

/**
 * The code the rule-ID resolution API returns, with a 400, when the given tags match
 * more rules than it may return. The browser recognizes it to tell the user to narrow
 * the tags filter instead of offering a retry that fails again.
 */
export const RULE_TAG_RESOLUTION_LIMIT_EXCEEDED_CODE = 'RULE_TAG_RESOLUTION_LIMIT_EXCEEDED';
