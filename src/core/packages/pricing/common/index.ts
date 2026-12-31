/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { ProductFeaturesRegistry } from './src/product_features_registry';
export type { IPricingTiersClient, PricingProduct, PricingProductFeature } from './src/types';
export type { IPricingProduct, TiersConfig } from './src/pricing_tiers_config';
export { PricingTiersClient } from './src/pricing_tiers_client';
export type { GetPricingResponseV1 as GetPricingResponse } from './src/types';
export type { PricingServiceStart } from './src/types';
