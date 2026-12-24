/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AWS_SSM_REGION_MAX_LENGTH } from './types';

// The Regions of the commercial and GovCloud partitions, such as `eu-west-1` and
// `us-gov-west-1`. Those of China (`cn-`) and of the isolated partitions (`us-iso-`, `us-isob-`)
// are refused: their endpoints are not under `amazonaws.com`, where requests are sent.
const SUPPORTED_AWS_REGION_PATTERN = /^(?!cn-)(?![a-z]{2}-iso)[a-z]{2}(-[a-z]+)+-\d$/;

/** Returns whether an AWS Systems Manager provider can read from this AWS Region. */
export const isSupportedAwsRegion = (region: string): boolean =>
  region.length <= AWS_SSM_REGION_MAX_LENGTH && SUPPORTED_AWS_REGION_PATTERN.test(region);
