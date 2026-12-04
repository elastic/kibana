/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransformPutTransformRequest } from '@elastic/elasticsearch/lib/api/types';
import type { IScopedClusterClient, Logger } from '@kbn/core/server';
import type { SLODefinition } from '../domain/models';
import { SecurityException } from '../errors';
import type { RetryOptions } from '../utils/retry';
import { ignoreAlreadyExistsAfterAmbiguousFailure, retryTransientEsErrors } from '../utils/retry';

type TransformId = string;

export type TransformType = 'rollup' | 'summary';

export interface TransformParamsGenerator {
  generate(
    slo: SLODefinition
  ): Promise<TransformPutTransformRequest> | TransformPutTransformRequest;
}

export interface TransformManagerOptions {
  transformType: TransformType;
  retryOptions?: RetryOptions;
}

export interface TransformCallOptions {
  signal: AbortSignal;
}

export interface TransformManager {
  install(slo: SLODefinition, options: TransformCallOptions): Promise<TransformId>;
  inspect(slo: SLODefinition): Promise<TransformPutTransformRequest>;
  start(transformId: TransformId, options: TransformCallOptions): Promise<void>;
  stop(transformId: TransformId, options: TransformCallOptions): Promise<void>;
  uninstall(transformId: TransformId, options: TransformCallOptions): Promise<void>;
  getVersion(transformId: TransformId, options: TransformCallOptions): Promise<number | undefined>;
}

export class DefaultTransformManager implements TransformManager {
  constructor(
    private generator: TransformParamsGenerator,
    private scopedClusterClient: IScopedClusterClient,
    private logger: Logger,
    private readonly options: TransformManagerOptions
  ) {}

  async install(slo: SLODefinition, { signal }: TransformCallOptions): Promise<TransformId> {
    const transformParams = await this.generator.generate(slo);
    try {
      await retryTransientEsErrors(
        ignoreAlreadyExistsAfterAmbiguousFailure(() =>
          this.scopedClusterClient.asSecondaryAuthUser.transform.putTransform(transformParams, {
            signal,
          })
        ),
        { logger: this.logger, retryOptions: this.options.retryOptions, signal }
      );
    } catch (err) {
      this.logFailure('Cannot install SLO transform.', 'transform_install_failed', err, {
        slo_id: slo.id,
        indicator_type: slo.indicator.type,
      });
      if (err.meta?.body?.error?.type === 'security_exception') {
        throw new SecurityException(err.meta.body.error.reason);
      }

      throw err;
    }

    return transformParams.transform_id;
  }

  async inspect(slo: SLODefinition): Promise<TransformPutTransformRequest> {
    return this.generator.generate(slo);
  }

  async start(transformId: TransformId, { signal }: TransformCallOptions): Promise<void> {
    try {
      await retryTransientEsErrors(
        () =>
          this.scopedClusterClient.asSecondaryAuthUser.transform.startTransform(
            { transform_id: transformId },
            { ignore: [409], signal }
          ),
        { logger: this.logger, retryOptions: this.options.retryOptions, signal }
      );
      if (this.options.transformType === 'rollup') {
        this.scheduleNowTransform(transformId, signal);
      }
    } catch (err) {
      this.logFailure('Cannot start SLO transform.', 'transform_start_failed', err, {
        transform_id: transformId,
      });
      throw err;
    }
  }

  async stop(transformId: TransformId, { signal }: TransformCallOptions): Promise<void> {
    try {
      await retryTransientEsErrors(
        () =>
          this.scopedClusterClient.asSecondaryAuthUser.transform.stopTransform(
            {
              transform_id: transformId,
              wait_for_completion: true,
              force: true,
              allow_no_match: true,
            },
            { ignore: [404], signal }
          ),
        { logger: this.logger, retryOptions: this.options.retryOptions, signal }
      );
    } catch (err) {
      this.logFailure('Cannot stop SLO transform.', 'transform_stop_failed', err, {
        transform_id: transformId,
      });
      throw err;
    }
  }

  async uninstall(transformId: TransformId, { signal }: TransformCallOptions): Promise<void> {
    try {
      await retryTransientEsErrors(
        () =>
          this.scopedClusterClient.asSecondaryAuthUser.transform.deleteTransform(
            { transform_id: transformId, force: true },
            { ignore: [404], signal }
          ),
        { logger: this.logger, retryOptions: this.options.retryOptions, signal }
      );
    } catch (err) {
      this.logFailure('Cannot uninstall SLO transform.', 'transform_uninstall_failed', err, {
        transform_id: transformId,
      });
      throw err;
    }
  }

  async getVersion(
    transformId: TransformId,
    { signal }: TransformCallOptions
  ): Promise<number | undefined> {
    try {
      const response = await retryTransientEsErrors(
        () =>
          this.scopedClusterClient.asSecondaryAuthUser.transform.getTransform(
            { transform_id: transformId },
            { signal }
          ),
        { logger: this.logger, retryOptions: this.options.retryOptions, signal }
      );

      if (response.count === 0) {
        return undefined;
      }

      return response.transforms[0]._meta?.version;
    } catch (err) {
      if (err.meta?.body?.error?.type === 'resource_not_found_exception') {
        return undefined;
      }

      this.logFailure(
        'Cannot retrieve SLO transform version.',
        'transform_get_version_failed',
        err,
        {
          transform_id: transformId,
        }
      );
      throw err;
    }
  }

  private scheduleNowTransform(transformId: TransformId, signal: AbortSignal): void {
    this.scopedClusterClient.asSecondaryAuthUser.transform
      .scheduleNowTransform({ transform_id: transformId }, { signal })
      .then(() => {
        this.logger.debug(`SLO transform [${transformId}] scheduled now successfully`);
      })
      .catch((e) => {
        this.logFailure('Cannot schedule now SLO transform.', 'transform_schedule_failed', e, {
          transform_id: transformId,
        });
      });
  }

  private logFailure(
    message: string,
    errorType: string,
    error: Error,
    labels: Record<string, string>
  ): void {
    this.logger.warn(message, {
      service: { name: 'transform_manager' },
      labels: { ...labels, transform_type: this.options.transformType, error_type: errorType },
      error,
    });
  }
}
