/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import type { KibanaRequest } from '@kbn/core/server';
import type { ActionsConfigurationUtilities } from '../actions_config';

/** A request built by a connector, sent without credentials: the agent adds them. */
export interface AgentConnectorRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
}

export interface AgentConnectorResponse {
  status: number;
  headers: Record<string, string>;
  /** The raw body; axios response transforms parse it like a direct response. */
  body: string;
  truncated: boolean;
}

export interface AgentConnectorSyncParams {
  connectorId: string;
  connectorTypeId: string;
  agentPolicyId: string;
  baseUrl: string;
  secrets: Record<string, unknown>;
  request?: KibanaRequest;
  /** `false` for a new connector: an integration that already exists is another connector's. */
  isUpdate: boolean;
}

/**
 * Runs requests of agent-based connectors on an Elastic Agent and keeps each
 * connector's agent-side configuration (target URL and credentials) in Fleet.
 * Registered by a plugin that depends on Fleet, so that actions doesn't.
 */
export interface AgentConnectorRunner {
  /**
   * Throws unless the user can manage integrations in Fleet. Saving or deleting an agent-based
   * connector changes an integration on the user's behalf, so it needs the same privileges.
   */
  ensureAuthorized(params: { request: KibanaRequest }): Promise<void>;
  /** Only runs requests through the integration that was created for this connector. */
  execute(params: {
    connectorId: string;
    connectorTypeId: string;
    agentPolicyId: string;
    request: AgentConnectorRequest;
    kibanaRequest?: KibanaRequest;
    signal?: AbortSignal;
  }): Promise<AgentConnectorResponse>;
  /** On an update, a failure can leave the integration changed. */
  syncConnector(params: AgentConnectorSyncParams): Promise<void>;
  /** Succeeds when there is no integration. */
  deleteConnector(params: { connectorId: string; request?: KibanaRequest }): Promise<void>;
}

// Credentials come from the connector's integration policy on the agent side.
const CREDENTIAL_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie']);

const toRequestHeaders = (headers: InternalAxiosRequestConfig['headers']) =>
  Object.entries(AxiosHeaders.from(headers).toJSON()).reduce<Record<string, string>>(
    (acc, [name, value]) => {
      if (value == null || CREDENTIAL_HEADERS.has(name.toLowerCase())) {
        return acc;
      }
      acc[name] = Array.isArray(value) ? value.join(', ') : String(value);
      return acc;
    },
    {}
  );

/**
 * An axios instance whose requests are sent through the runner instead of the
 * network. No auth is configured on it: Kibana never adds the credentials.
 */
export const createAgentAxiosInstance = ({
  runner,
  connectorId,
  connectorTypeId,
  agentPolicyId,
  configurationUtilities,
  kibanaRequest,
  signal,
}: {
  runner: AgentConnectorRunner;
  connectorId: string;
  connectorTypeId: string;
  agentPolicyId: string;
  configurationUtilities: ActionsConfigurationUtilities;
  kibanaRequest?: KibanaRequest;
  signal?: AbortSignal;
}): AxiosInstance => {
  const instance = axios.create({ signal, maxRedirects: 0 });

  instance.interceptors.request.use((config: InternalAxiosRequestConfig) => {
    configurationUtilities.ensureUriAllowed(instance.getUri(config));
    return config;
  });

  instance.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    // Request transforms have already run, so JSON bodies are strings here.
    if (config.data != null && typeof config.data !== 'string') {
      throw new Error('Agent-based connectors only support text request bodies');
    }
    const res = await runner.execute({
      connectorId,
      connectorTypeId,
      agentPolicyId,
      request: {
        method: (config.method ?? 'get').toUpperCase(),
        url: instance.getUri(config),
        headers: toRequestHeaders(config.headers),
        ...(config.data != null ? { body: config.data } : {}),
      },
      kibanaRequest,
      signal: config.signal as AbortSignal | undefined,
    });
    if (res.truncated) {
      // Without "maxContentLength" in the message: workflows would tell users to raise
      // `max-step-size`, which doesn't change the agent's limit.
      throw new AxiosError(
        'The request was sent, but the response is too large to return through Elastic Agent. Request less data, for example with filters or paging.',
        AxiosError.ERR_BAD_RESPONSE,
        config
      );
    }
    const response: AxiosResponse = {
      data: res.body,
      status: res.status,
      statusText: '',
      headers: new AxiosHeaders(res.headers),
      config,
      request: {},
    };
    if (config.validateStatus && !config.validateStatus(res.status)) {
      throw new AxiosError(
        `Request failed with status code ${res.status}`,
        res.status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
        config,
        response.request,
        response
      );
    }
    return response;
  };

  return instance;
};
