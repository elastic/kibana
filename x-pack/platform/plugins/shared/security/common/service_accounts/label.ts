/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * What to call a service account where one label stands for it: its full name when it has one,
 * else its name. Kibana sets `name` on every account it reads, so there is always something to
 * show. On UIAM it is the same text as `fullName`, copied from UIAM's `name`.
 */
export const getServiceAccountLabel = ({
  fullName,
  name,
}: {
  fullName?: string;
  name: string;
}): string => fullName?.trim() || name;
