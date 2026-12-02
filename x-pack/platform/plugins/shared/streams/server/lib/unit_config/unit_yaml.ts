/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import YAML from 'yaml';
import type { StreamsUnit } from '@kbn/streams-schema';

/** The authored unit as the `unit_yaml` every Streams backend service compiles. */
export const serializeUnitYaml = (unit: StreamsUnit.Configuration): string => YAML.stringify(unit);
