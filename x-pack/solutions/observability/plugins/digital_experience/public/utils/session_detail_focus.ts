/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as t from 'io-ts';

/**
 * The part of a session's details page a link asks to be brought into view. A query parameter, as
 * the typed router has no fragment, so a shared link or a reload lands on the same part.
 */
export const sessionDetailFocusRt = t.literal('replay');

export type SessionDetailFocus = t.TypeOf<typeof sessionDetailFocusRt>;
