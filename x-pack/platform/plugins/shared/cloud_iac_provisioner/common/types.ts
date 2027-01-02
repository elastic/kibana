/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface IacProvisionerPolicyTemplate {
  name: string;
  enabledInputs: string[];
}

export interface IacProvisionerIntegration {
  name: string;
  version: string;
  policyTemplates: IacProvisionerPolicyTemplate[];
}

export interface IacProvisionerRenderRequest {
  provider: string;
  workflow: string;
  integrations: IacProvisionerIntegration[];
  /** Digest of the template the caller already holds. Omitted on a first render. */
  templateSha?: string;
}

export interface IacProvisionerBlueprint {
  id: string;
  version: string;
}

export interface IacProvisionerRenderResponse {
  /** Pre-signed URL of the rendered template, present when `render` is true. It embeds credentials and must not be logged. */
  artifactUrl?: string;
  /** When the pre-signed URL expires, present with `artifactUrl`. */
  expiresAt?: string;
  templateSha: string;
  /** True when the caller must deploy the artifact. False when the template behind `templateSha` still matches. */
  render: boolean;
  blueprint: IacProvisionerBlueprint;
}
