/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { StreamsAppStartDependencies } from '../../../types';

export interface DestinationApiKeyServicesDeps {
  streamsRepositoryClient: StreamsAppStartDependencies['streams']['streamsRepositoryClient'];
  unitId: string;
}

export type DestinationApiKeyGenerationDeps = DestinationApiKeyServicesDeps;

/** The unit save mints a local Elasticsearch destination key, so the client only checks privileges. */
export interface DestinationApiKeyServices {
  checkPrivileges: (patterns: string[]) => Promise<void>;
}

export const createDestinationApiKeyServices = ({
  streamsRepositoryClient,
}: DestinationApiKeyServicesDeps): DestinationApiKeyServices => ({
  checkPrivileges: async (patterns) => {
    const { canCreate, errorMessage } = await streamsRepositoryClient.fetch(
      'POST /internal/streams/destinations/api_key/privileges',
      { params: { body: { patterns } }, signal: null }
    );
    if (!canCreate) {
      throw new Error(
        errorMessage ??
          i18n.translate('xpack.streams.destinations.apiKeyPrivilegeCheckErrorMessage', {
            defaultMessage: "Your account can't create an API key for this destination.",
          })
      );
    }
  },
});
