/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const ACTION_POLICY_NOT_FOUND_DESCRIPTION =
  'Indicates an action policy with the given ID does not exist.';

export const ACTION_POLICY_ALREADY_EXISTS_DESCRIPTION =
  'Indicates an action policy with the given ID already exists.';

export const ACTION_POLICY_VERSION_CONFLICT_DESCRIPTION =
  'Indicates the action policy was concurrently updated by another caller.';

export const ACTION_POLICY_LICENSE_FORBIDDEN_DESCRIPTION =
  'Indicates the user does not have the required privileges, or the current license does not support action policies. Creating, updating, upserting, and enabling action policies requires an active Enterprise license. Reading, disabling, snoozing, deleting, and rotating the API key of an existing policy do not, so existing policies can still be maintained after a license lapses.';

export const ACTION_POLICY_API_KEY_DESCRIPTION =
  'The action policy gets a new API key based on the credentials of this request. Its destination workflows run with that key unless they run as a service account.\n\n' +
  'If you authenticate with an Elasticsearch API key, the policy stores that key instead of creating its own. Kibana does not invalidate that key when the policy gets a new key later.\n\n' +
  'Elastic Cloud API keys are not supported and return a `400` error. Use an Elasticsearch API key or a user session instead.';

export const ACTION_POLICY_UPSERT_CONFLICT_DESCRIPTION =
  'Indicates the action policy was created or updated concurrently by another caller.';
