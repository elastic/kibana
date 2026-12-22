/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface StackConfig {
  esUrl: string;
  kibanaUrl: string;
  user: string;
  password: string;
  apiKey?: string;
}

const valueOf = (args: readonly string[], name: string): string | undefined => {
  const at = args.indexOf(name);
  const value = at >= 0 ? args[at + 1] : undefined;
  return value && !value.startsWith('--') ? value : undefined;
};

export const stackConfigFrom = (args: readonly string[], env: NodeJS.ProcessEnv): StackConfig => {
  const esUrl = valueOf(args, '--es');
  const kibanaUrl = valueOf(args, '--kibana');
  const missing = [
    ['--es', esUrl],
    ['--kibana', kibanaUrl],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length) {
    throw new Error(
      `${missing.join(' and ')} must be given as a URL. There are no defaults, so a run can never reach a stack by accident`
    );
  }
  return {
    esUrl: esUrl as string,
    kibanaUrl: kibanaUrl as string,
    user: valueOf(args, '--user') ?? 'elastic',
    password: valueOf(args, '--password') ?? 'changeme',
    apiKey: env.ES_API_KEY ?? env.ELASTIC_API_KEY,
  };
};
