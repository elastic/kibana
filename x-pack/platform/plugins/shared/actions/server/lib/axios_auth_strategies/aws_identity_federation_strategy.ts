/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AxiosError, AxiosInstance } from 'axios';
import type { GetTokenOpts } from '@kbn/connector-specs';
import {
  AWS_STS_TOKEN_TYPE,
  getAwsFederatedCredentials,
} from '../aws_identity_federation/get_aws_federated_credentials';
import type { AxiosAuthStrategy, AuthStrategyDeps } from './types';

/**
 * Serves the `aws_identity_federation` auth type: exchanges the Elastic workload identity token
 * for temporary credentials of the connector's IAM role and caches them per connector.
 */
export class AwsIdentityFederationStrategy implements AxiosAuthStrategy {
  /**
   * AWS answers a revoked or expired session token with 403, so the cached credentials are
   * dropped on that status and the next execution assumes the role again. Other statuses keep
   * the cache: a missing resource or a permission denied for the role is not a credential fault.
   */
  installResponseInterceptor(axiosInstance: AxiosInstance, deps: AuthStrategyDeps): void {
    const { connectorId, connectorTokenClient, logger } = deps;
    if (!connectorTokenClient) {
      throw new Error('ConnectorTokenClient is required for AWS identity federation');
    }
    axiosInstance.interceptors.response.use(undefined, async (error: AxiosError) => {
      if (error.response?.status === 403) {
        try {
          await connectorTokenClient.deleteConnectorTokens({
            connectorId,
            tokenType: AWS_STS_TOKEN_TYPE,
          });
        } catch (err) {
          logger.warn(
            `Not able to delete the cached AWS credentials for connectorId: ${connectorId} due to error: ${err.message}`
          );
        }
      }
      return Promise.reject(error);
    });
  }

  async getToken(opts: GetTokenOpts, deps: AuthStrategyDeps): Promise<string | null> {
    if (opts.authType !== 'aws_identity_federation') {
      throw new Error('AwsIdentityFederationStrategy received non-aws_identity_federation opts');
    }
    const { connectorId, connectorTokenClient, workloadIdentity, logger, configurationUtilities } =
      deps;
    return getAwsFederatedCredentials({
      opts,
      connectorId,
      connectorTokenClient,
      workloadIdentity,
      logger,
      configurationUtilities,
    });
  }
}
