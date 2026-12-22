/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * What to call a service account where one label stands for it: its full name when it has one,
 * else its name. Every account has a name, so there is always something to show.
 */
export const getServiceAccountLabel = ({
  fullName,
  name,
}: {
  fullName?: string;
  name: string;
}): string => fullName?.trim() || name;

/**
 * The name to show after the label in subdued text. It is the account's name when that adds
 * something, so it is absent when there is no full name, no name, or both read the same.
 */
export const getServiceAccountSecondaryName = ({
  fullName,
  name,
}: {
  fullName?: string;
  name?: string;
}): string | undefined => {
  const trimmedFullName = fullName?.trim();
  return trimmedFullName && name && name !== trimmedFullName ? name : undefined;
};
