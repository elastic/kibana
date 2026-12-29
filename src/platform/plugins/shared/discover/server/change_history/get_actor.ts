/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** The user of a history event; `full_name` is resolved by the history client when available. */
interface HistoryUser {
  id?: string;
  name: string;
  full_name?: string;
}

/** The actor of a history event, shown by full name when the profile is known. */
export const getActor = ({ id, name, full_name: fullName }: HistoryUser) => ({
  name: fullName || name,
  id,
});
