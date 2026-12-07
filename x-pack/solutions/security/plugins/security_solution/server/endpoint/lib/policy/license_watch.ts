/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Subscription } from 'rxjs';
import pRetry from 'p-retry';

import type { Logger } from '@kbn/core/server';
import type { PackagePolicy } from '@kbn/fleet-plugin/common';
import type { ILicense } from '@kbn/licensing-types';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

import type { PolicyData } from '@kbn/security-solution-endpoint-common';
import {
  isEndpointPolicyValidForLicense,
  unsetPolicyFeaturesAccordingToLicenseLevel,
} from '../../../../common/license/policy_config';
import type { LicenseService } from '../../../../common/license/license';
import { getPolicyDataForUpdate } from '../../../../common/endpoint/service/policy';
import type { EndpointAppContextService } from '../../endpoint_app_context_services';

const STOPPED_MESSAGE = 'PolicyWatcher stopped, abandoning in-flight endpoint policy license check';

export class PolicyWatcher {
  private logger: Logger;
  private subscription: Subscription | undefined;
  private isStopped = false;

  constructor(private readonly endpointServices: EndpointAppContextService) {
    this.logger = endpointServices.createLogger('PolicyWatcher');
  }

  public start(licenseService: LicenseService) {
    this.subscription = licenseService.getLicenseInformation$()?.subscribe(this.watch.bind(this));
  }

  /** Unsubscribes from license changes and abandons any in-flight check before endpoint services stop */
  public stop() {
    this.isStopped = true;

    if (this.subscription) {
      this.subscription.unsubscribe();
      this.subscription = undefined;
    }
  }

  public async watch(license: ILicense) {
    const fleetServices = this.endpointServices.getInternalFleetServices();
    const esClient = this.endpointServices.getInternalEsClient();

    this.logger.debug(
      `Checking endpoint policies for compliance with license level [${license.type}]`
    );

    let totalUpdates = 0;
    let page = 1;
    let response: {
      items: PackagePolicy[];
      total: number;
      page: number;
      perPage: number;
    } = { items: [], total: 0, page: 0, perPage: 0 };
    do {
      try {
        await pRetry(
          async () => {
            if (this.isStopped) {
              throw new pRetry.AbortError(STOPPED_MESSAGE);
            }

            const soClient =
              this.endpointServices.savedObjects.createInternalUnscopedSoClient(false);

            response = await fleetServices.packagePolicy.list(soClient, {
              page: page++,
              perPage: 100,
              kuery: fleetServices.endpointPolicyKuery,
              spaceId: '*',
            });
          },
          {
            retries: 3,
            minTimeout: 1000,
            maxTimeout: 5000,
            onFailedAttempt: (error) => {
              if (error.retriesLeft) {
                this.logger.debug(
                  `attempt ${error.attemptNumber} to fetch endpoint policies failed. Trying again. [ERROR: ${error.message}]`
                );
                return;
              }
              this.logger.warn(
                `Unable to verify endpoint policies in line with license change: failed to fetch package policies: ${error.message}`
              );
            },
          }
        );
      } catch {
        if (this.isStopped) {
          this.logger.debug(STOPPED_MESSAGE);
        }
        return;
      }

      this.logger.debug(
        () => `Processing page [${page - 1}] with [${response.items.length}] endpoint policies`
      );

      for (const policy of response.items as PolicyData[]) {
        if (this.isStopped) {
          this.logger.debug(STOPPED_MESSAGE);
          return;
        }

        const updatePolicy = getPolicyDataForUpdate(policy);
        const policyConfig = updatePolicy.inputs[0].config.policy.value;

        try {
          if (!isEndpointPolicyValidForLicense(policyConfig, license)) {
            this.logger.debug(
              `Endpoint policy [${policy.id}] needs updates in order to make it compliant with License [${license.type}]`
            );

            updatePolicy.inputs[0].config.policy.value = unsetPolicyFeaturesAccordingToLicenseLevel(
              policyConfig,
              license
            );

            const soClientForPolicyUpdate =
              this.endpointServices.savedObjects.createInternalScopedSoClient({
                spaceId: policy.spaceIds?.at(0) ?? DEFAULT_SPACE_ID,
                readonly: false,
              });

            await pRetry(
              async () => {
                if (this.isStopped) {
                  throw new pRetry.AbortError(STOPPED_MESSAGE);
                }

                await fleetServices.packagePolicy.update(
                  soClientForPolicyUpdate,
                  esClient,
                  policy.id,
                  updatePolicy
                );
              },
              {
                retries: 3,
                minTimeout: 1000,
                maxTimeout: 5000,
                onFailedAttempt: (error) => {
                  if (error.retriesLeft) {
                    this.logger.debug(
                      `attempt ${error.attemptNumber} to update endpoint policy [${policy.id}] failed. Trying again. [ERROR: ${error.message}]`
                    );
                    return;
                  }
                  this.logger.warn(`Unable to remove platinum features from policy ${policy.id}`);
                  this.logger.warn(error.message);
                },
              }
            );

            totalUpdates++;
          }
        } catch (error) {
          if (this.isStopped) {
            this.logger.debug(STOPPED_MESSAGE);
            return;
          }

          this.logger.warn(
            `Failure while attempting to verify Endpoint Policy features for policy [${policy.id}]`
          );
          this.logger.warn(error);
        }
      }
    } while (response.page * response.perPage < response.total);

    this.logger.debug(
      `Checks of endpoint policies for compliance with License [${license.type}] done.${
        totalUpdates > 0 ? ` [${totalUpdates}] policies were updated` : ''
      }`
    );
  }
}
