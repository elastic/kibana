/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const LICENSE_TOO_LOW = i18n.translate(
  'xpack.osquery.liveQueryActions.error.licenseTooLow',
  {
    defaultMessage: 'At least Platinum license is required to use Response Actions.',
  }
);

export const PARAMETER_NOT_FOUND = i18n.translate(
  'xpack.osquery.liveQueryActions.error.notFoundParameters',
  {
    defaultMessage:
      "This query hasn't been called due to parameter used and its value not found in the alert.",
  }
);

export const SAVED_QUERY_NOT_FOUND = i18n.translate(
  'xpack.osquery.liveQueryActions.error.savedQueryNotFound',
  {
    defaultMessage:
      "This query hasn't been called because the saved query it references no longer exists or is not available in this space.",
  }
);

export const PACK_NOT_FOUND = i18n.translate('xpack.osquery.liveQueryActions.error.packNotFound', {
  defaultMessage:
    "This query hasn't been called because the pack it references no longer exists or is not available in this space.",
});

export const SAVED_QUERY_LOOKUP_FAILED = i18n.translate(
  'xpack.osquery.liveQueryActions.error.savedQueryLookupFailed',
  {
    defaultMessage:
      "This query hasn't been called because the saved query it references could not be loaded.",
  }
);

export const PACK_LOOKUP_FAILED = i18n.translate(
  'xpack.osquery.liveQueryActions.error.packLookupFailed',
  {
    defaultMessage:
      "This query hasn't been called because the pack it references could not be loaded.",
  }
);

export const QUERY_NOT_PROVIDED = i18n.translate(
  'xpack.osquery.liveQueryActions.error.queryNotProvided',
  {
    defaultMessage: "This query hasn't been called because no SQL query was provided.",
  }
);

export const AGENT_INTEGRATION_NOT_INSTALLED = i18n.translate(
  'xpack.osquery.liveQueryActions.error.agentIntegrationNotInstalled',
  {
    defaultMessage: 'The host does not have the Osquery Manager integration installed',
  }
);
