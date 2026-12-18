/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FtrProviderContext } from '@kbn/ftr-common-functional-services';
import { withInternalOrigin } from '@kbn/ftr-common-functional-services';

import { services as xpackApiIntegrationServices } from '../../../api_integration/services';

export const services = {
  ...xpackApiIntegrationServices,
  supertest: (context: FtrProviderContext) =>
    withInternalOrigin(xpackApiIntegrationServices.supertest(context)),
  supertestWithoutAuth: (context: FtrProviderContext) =>
    withInternalOrigin(xpackApiIntegrationServices.supertestWithoutAuth(context)),
};
