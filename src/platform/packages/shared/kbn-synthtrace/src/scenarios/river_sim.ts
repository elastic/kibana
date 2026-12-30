/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Readable } from 'node:stream';
import type { Fields, SynthtraceGenerator } from '@kbn/synthtrace-client';
import { Serializable } from '@kbn/synthtrace-client';
import type { Scenario } from '../cli/scenario';
import type { SynthGenerator } from '../lib/utils/with_client';
import apmServices from './logs_and_metrics_custom_error_rate';
import apmHosts from './logs_traces_hosts';
import claims from './sigevents';

const scenarios = {
  'apm-services': apmServices,
  'apm-hosts': apmHosts,
  claims,
};

class LabeledDocument<T extends Fields> extends Serializable<T> {
  constructor(
    private readonly document: Serializable<T>,
    private readonly source: string
  ) {
    super(document.fields);
  }

  override serialize(): T[] {
    return this.document.serialize().map((doc) => ({ ...doc, 'labels.river_sim': this.source }));
  }
}

function labelGenerator<T extends Fields>(
  generator: SynthGenerator<T>,
  source: string
): SynthGenerator<T> {
  const label = (entry: Serializable<T>) => new LabeledDocument(entry, source);

  function* labelEntries(entries: SynthtraceGenerator<T>): SynthtraceGenerator<T> {
    for (const entry of entries) yield label(entry);
  }

  if (Array.isArray(generator)) return generator.map(labelEntries);
  if (generator instanceof Readable) return generator.map(label);
  return labelEntries(generator);
}

const riverSim: Scenario = async (options) => {
  const { source, ...scenarioOpts } = options.scenarioOpts ?? {};
  if (typeof source !== 'string' || !Object.hasOwn(scenarios, source)) {
    throw new Error('Select a River simulation source: apm-services, apm-hosts, or claims');
  }

  const scenario: Scenario = scenarios[source as keyof typeof scenarios];
  const wrapped = await scenario({ ...options, scenarioOpts });
  return {
    ...wrapped,
    generate: (args) => {
      const generators = wrapped.generate(args);
      return (Array.isArray(generators) ? generators : [generators]).map(
        ({ client, generator }) => ({
          client,
          generator: labelGenerator(generator, source),
        })
      );
    },
  };
};

export default riverSim;
