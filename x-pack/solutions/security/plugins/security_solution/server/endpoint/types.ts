/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LoggerFactory } from '@kbn/core/server';

import type { DeepReadonly } from 'utility-types';

import type { HostMetadata } from '@kbn/security-solution-endpoint-common';
import type { ConfigType } from '../config';
import type { EndpointAppContextService } from './endpoint_app_context_services';
import type { ExperimentalFeatures } from '../../common/experimental_features';

/**
 * The context for Endpoint apps.
 */
export interface EndpointAppContext {
  logFactory: LoggerFactory;

  /**
   * @deprecated use `EndpointAppContext.serverConfig` property instead
   */
  config(): Promise<ConfigType>;

  serverConfig: DeepReadonly<ConfigType>;

  experimentalFeatures: ExperimentalFeatures;

  /**
   * Object readiness is tied to plugin start method
   */
  service: EndpointAppContextService;
}

export interface HostListQueryResult {
  resultLength: number;
  resultList: HostMetadata[];
}

export interface HostQueryResult {
  resultLength: number;
  result: HostMetadata | undefined;
}
