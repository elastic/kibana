/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ElasticsearchClient,
  IKibanaResponse,
  KibanaRequest,
  KibanaResponseFactory,
  Logger,
  RequestHandlerContext,
} from '@kbn/core/server';

interface HandleRequestOptions<T extends object> {
  context: RequestHandlerContext;
  request: KibanaRequest;
  response: KibanaResponseFactory;
  logger: Logger;
  errorMessage: string;
  load: (client: ElasticsearchClient, signal: AbortSignal) => Promise<T | undefined>;
}

/** Loads data as the current user, cancelling with the request and keeping error details private. */
export const handleRequest = async <T extends object>({
  context,
  request,
  response,
  logger,
  errorMessage,
  load,
}: HandleRequestOptions<T>): Promise<IKibanaResponse> => {
  const controller = new AbortController();
  const subscription = request.events.aborted$.subscribe(() => controller.abort());
  try {
    const { elasticsearch } = await context.core;
    const body = await load(elasticsearch.client.asCurrentUser, controller.signal);
    if (body === undefined) return response.notFound();
    return response.ok({ body });
  } catch {
    if (controller.signal.aborted) {
      return response.customError({ statusCode: 499, body: { message: 'Request cancelled' } });
    }
    logger.error(errorMessage);
    return response.customError({ statusCode: 500, body: { message: errorMessage } });
  } finally {
    subscription.unsubscribe();
  }
};
