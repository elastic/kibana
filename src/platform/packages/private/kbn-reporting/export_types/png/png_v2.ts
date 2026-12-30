/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Boom from '@hapi/boom';
import apm from 'elastic-apm-node';
import { withActiveSpan } from '@kbn/tracing-utils';
import type { Observable } from 'rxjs';
import { finalize, fromEventPattern, lastValueFrom, map, mergeMap, of, takeUntil, tap } from 'rxjs';

import type { LicenseType } from '@kbn/licensing-types';
import {
  LICENSE_TYPE_CLOUD_STANDARD,
  LICENSE_TYPE_ENTERPRISE,
  LICENSE_TYPE_GOLD,
  LICENSE_TYPE_PLATINUM,
  LICENSE_TYPE_TRIAL,
  REPORTING_REDIRECT_LOCATOR_STORE_KEY,
  RenderServiceSaturatedError,
} from '@kbn/reporting-common';
import type { LocatorParams, TaskRunResult } from '@kbn/reporting-common/types';
import type { JobParamsPNGV2, TaskPayloadPNGV2 } from '@kbn/reporting-export-types-png-common';
import { PNG_JOB_TYPE_V2, PNG_REPORT_TYPE_V2 } from '@kbn/reporting-export-types-png-common';
import type { RunTaskOpts } from '@kbn/reporting-server';
import {
  ExportType,
  getFullRedirectAppUrl,
  REPORTING_TRANSACTION_TYPE,
} from '@kbn/reporting-server';

/** Capture size for jobs created without layout dimensions, matching the default browser viewport. */
export const DEFAULT_PNG_DIMENSIONS = { width: 1950, height: 1200 } as const;

/**
 * PNG v2 takes one locator, but API callers often send a one-item array, as PDF v2 takes. Without
 * this the array reaches the reporting redirect, which never opens the page, and every render
 * waits out its timeout. Anything else that is not a locator with an id and params is rejected.
 */
export const toSingleLocatorParams = (
  locatorParams: LocatorParams | LocatorParams[] | undefined
): LocatorParams => {
  const locator =
    Array.isArray(locatorParams) && locatorParams.length === 1 ? locatorParams[0] : locatorParams;
  if (
    !locator ||
    Array.isArray(locator) ||
    typeof locator !== 'object' ||
    typeof locator.id !== 'string' ||
    !locator.params ||
    typeof locator.params !== 'object'
  ) {
    throw Boom.badRequest(
      'Invalid Job params: locatorParams must be a single locator with an id and params'
    );
  }
  return locator;
};

export class PngExportType extends ExportType<JobParamsPNGV2, TaskPayloadPNGV2> {
  id = PNG_REPORT_TYPE_V2;
  name = 'PNG';
  jobType = PNG_JOB_TYPE_V2;
  jobContentEncoding = 'base64' as const;
  jobContentExtension = 'png' as const;
  validLicenses: LicenseType[] = [
    LICENSE_TYPE_TRIAL,
    LICENSE_TYPE_CLOUD_STANDARD,
    LICENSE_TYPE_GOLD,
    LICENSE_TYPE_PLATINUM,
    LICENSE_TYPE_ENTERPRISE,
  ];

  constructor(...args: ConstructorParameters<typeof ExportType>) {
    super(...args);
    this.logger = this.logger.get('png-export-v2');
  }

  /**
   * @params JobParamsPNGV2
   * @returns jobParams
   */
  public createJob = async ({ locatorParams, ...jobParams }: JobParamsPNGV2) => {
    return {
      ...jobParams,
      locatorParams: [toSingleLocatorParams(locatorParams)],
      isDeprecated: false,
      browserTimezone: jobParams.browserTimezone,
      forceNow: new Date().toISOString(),
    };
  };

  /**
   *
   * @param jobId
   * @param payload
   * @param cancellationToken
   * @param stream
   */
  public runTask = ({
    jobId,
    payload,
    request,
    taskInstanceFields,
    cancellationToken,
    stream,
  }: RunTaskOpts<TaskPayloadPNGV2>) => {
    return withActiveSpan(
      'execute-job-pdf-v2',
      { attributes: { 'transaction.type': REPORTING_TRANSACTION_TYPE } },
      async () => {
        const logger = this.logger.get('execute-job');
        const apmTrans = apm.startTransaction('execute-job-pdf-v2', REPORTING_TRANSACTION_TYPE);
        const apmGetAssets = apmTrans.startSpan('get-assets', 'setup');
        let apmGeneratePng: { end: () => void } | null | undefined;

        const process$: Observable<TaskRunResult> = of(1).pipe(
          mergeMap(() => {
            const url = getFullRedirectAppUrl(
              this.config,
              this.getServerInfo(),
              payload.spaceId,
              payload.forceNow
            );

            const [locatorParams] = payload.locatorParams;

            apmGetAssets?.end();
            apmGeneratePng = apmTrans.startSpan('generate-png-pipeline', 'execute');

            const { dimensions } = payload.layout ?? {};
            if (!dimensions) {
              logger.warn(
                `Report has no layout dimensions; capturing at the default size of ${DEFAULT_PNG_DIMENSIONS.width}x${DEFAULT_PNG_DIMENSIONS.height}.`
              );
            }
            const layout = {
              ...payload.layout,
              id: 'preserve_layout' as const,
              dimensions: dimensions ?? DEFAULT_PNG_DIMENSIONS,
            };

            const apmScreenshots = apmTrans?.startSpan('screenshots-pipeline', 'setup');
            let apmBuffer: typeof apm.currentSpan;

            return this.startDeps
              .screenshotting!.getScreenshots({
                format: 'png',
                browserTimezone: payload.browserTimezone,
                layout,
                request,
                urls: [[url, { [REPORTING_REDIRECT_LOCATOR_STORE_KEY]: locatorParams }]],
                taskInstanceFields,
                logger,
              })
              .pipe(
                tap(({ metrics }) => {
                  if (metrics) {
                    apmTrans.setLabel('cpu', metrics.cpu, false);
                    apmTrans.setLabel('memory', metrics.memory, false);
                  }
                  apmScreenshots?.end();
                  apmBuffer = apmTrans.startSpan('get-buffer', 'output') ?? null;
                }),
                map(({ metrics, results }) => ({
                  metrics,
                  buffer: results[0].screenshots[0].data,
                  warnings: results.reduce((found, current) => {
                    if (current.error) {
                      found.push(current.error.message);
                    }
                    if (current.renderErrors) {
                      found.push(...current.renderErrors);
                    }
                    return found;
                  }, [] as string[]),
                })),
                tap(({ buffer }) => {
                  logger.debug(`PNG buffer byte length: ${buffer.byteLength}`, { tags: [jobId] });
                  apmTrans.setLabel('byte-length', buffer.byteLength, false);
                }),
                finalize(() => {
                  apmBuffer?.end();
                  apmTrans.end();
                })
              );
          }),
          tap(({ buffer }) => stream.write(buffer)),
          map(({ metrics, warnings }) => ({
            content_type: 'image/png',
            metrics: { png: metrics },
            warnings,
          })),
          tap({
            error: (error) =>
              // Waiting for render capacity is routine; the task logs that it will run again.
              error instanceof RenderServiceSaturatedError
                ? logger.debug(error.message, { tags: [jobId] })
                : logger.error(error, { tags: [jobId] }),
          }),
          finalize(() => apmGeneratePng?.end())
        );

        const stop$ = fromEventPattern(cancellationToken.on);
        return lastValueFrom(process$.pipe(takeUntil(stop$)));
      }
    );
  };
}
