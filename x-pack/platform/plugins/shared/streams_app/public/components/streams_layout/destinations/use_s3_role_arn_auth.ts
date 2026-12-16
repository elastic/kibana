/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { S3_ROLE_ARN_AUTH_FEATURE_FLAG } from '@kbn/streams-plugin/common';
import type { S3RoleTrustResponse } from '@kbn/streams-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { useStreamsAppFetch } from '../../../hooks/use_streams_app_fetch';

/** Whether the S3 form offers Role ARN authentication. */
export const useS3RoleArnAuth = (): boolean => {
  const {
    core: { featureFlags },
  } = useKibana();
  return featureFlags.useBooleanValue(S3_ROLE_ARN_AUTH_FEATURE_FLAG, false);
};

/** The trust values of the Role ARN fields, fetched when the component using it mounts. */
export const useS3RoleTrust = (): S3RoleTrustResponse | undefined => {
  const {
    dependencies: {
      start: { streams },
    },
  } = useKibana();
  const { value } = useStreamsAppFetch(
    ({ signal }) =>
      streams.streamsRepositoryClient.fetch('GET /internal/streams/destinations/_s3_role_trust', {
        signal,
      }),
    [streams.streamsRepositoryClient]
  );
  return value;
};
