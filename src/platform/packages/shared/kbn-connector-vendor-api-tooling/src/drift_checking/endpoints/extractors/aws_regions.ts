/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isRecord } from '../../../emulator/schema/schema_walk';
import type { EndpointExtractor } from '../extractors';

/** Regions in these partitions are served from `<service>.<region>.amazonaws.com`. */
const REGION_DNS_SUFFIX = 'amazonaws.com';

/**
 * The AWS regions of botocore's endpoint data whose hosts are `<service>.<region>.amazonaws.com`
 * (the `aws` and `aws-us-gov` partitions; China, ISO and the European Sovereign Cloud use other
 * suffixes). They are the values the `region` variable has to accept, not hosts.
 */
export const awsRegions: EndpointExtractor = (text) => {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch (error) {
    return { error: `The document didn't parse: ${(error as Error).message}` };
  }
  const partitions =
    isRecord(document) && Array.isArray(document.partitions) ? document.partitions : [];
  const regions = partitions.flatMap((partition): string[] =>
    isRecord(partition) && partition.dnsSuffix === REGION_DNS_SUFFIX && isRecord(partition.regions)
      ? Object.keys(partition.regions)
      : []
  );
  return regions.length > 0
    ? { hosts: [], values: [{ variable: 'region', values: regions }] }
    : { error: 'No partition with the amazonaws.com suffix lists regions.' };
};
