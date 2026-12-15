/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Every public API route sits under this prefix of the tenant's API URL. */
export const API_PREFIX = '/public_api/v1';

/** The list APIs return at most 100 rows per request (search_to - search_from). */
export const PAGE_SIZE = 100;

/** Endpoint id filters on list actions (one page of results). */
export const MAX_FILTER_ENDPOINTS = 100;

export const SHA256_PATTERN = /^[A-Fa-f0-9]{64}$/;

/** Endpoint ids per response action call (the vendor documents up to 1000 endpoints). */
export const MAX_RESPONSE_ENDPOINTS = 1000;

/** Isolate and unisolate read the state of every id in one lookup page, so they take one page of ids. */
export const MAX_ISOLATE_ENDPOINTS = PAGE_SIZE;

/** File retrieval: up to 20 files from no more than 10 endpoints (documented). */
export const MAX_RETRIEVE_ENDPOINTS = 10;
export const MAX_RETRIEVE_PATHS = 20;

/** Issue ids per updateIssue call (one request per id). */
export const MAX_ISSUE_UPDATES = 50;

/** Largest action id sent as a JSON integer (Number.MAX_SAFE_INTEGER, compared as a string). */
export const MAX_SAFE_ACTION_ID = '9007199254740991';

/** is_isolated values that mean the endpoint is, or is becoming, isolated or released. */
export const ISOLATED_STATES = ['AGENT_ISOLATED', 'AGENT_PENDING_ISOLATION'];
export const UNISOLATED_STATES = ['AGENT_UNISOLATED', 'AGENT_PENDING_ISOLATION_CANCELLATION'];
