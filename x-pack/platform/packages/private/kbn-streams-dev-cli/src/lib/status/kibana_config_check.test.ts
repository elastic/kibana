/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FlagsReader } from '@kbn/dev-cli-runner';
import { parse } from 'yaml';
import { compareKibanaSettings, getRequiredKibanaSettings } from '../../config/kibana_dev_config';
import { resolveSettings } from '../../config/settings';
import { describeKibanaSettings } from './kibana_config_check';

const CONFIG_PATH = '/repo/config/kibana.dev.yml';
const REQUIRED = getRequiredKibanaSettings(resolveSettings(new FlagsReader({}), {}), '/key');

/** A config that holds every required setting, with the distributor URL replaced. */
const configWithDistributorUrl = (url: string | undefined): unknown => {
  const config: Record<string, unknown> = Object.fromEntries(
    REQUIRED.map(({ key, value }) => [key, value])
  );
  if (url === undefined) {
    delete config['xpack.streams.distributor.url'];
  } else {
    config['xpack.streams.distributor.url'] = url;
  }
  return parse(JSON.stringify(config));
};

const checkWithUrl = (url: string | undefined) =>
  describeKibanaSettings(
    compareKibanaSettings(REQUIRED, configWithDistributorUrl(url)),
    CONFIG_PATH
  );

describe('describeKibanaSettings', () => {
  it.each([
    ['the distributor', 'https://localhost:18443', 'ok'],
    ['the recording proxy', 'http://localhost:18444', 'warning'],
    ['somewhere else', 'https://localhost:1', 'missing'],
    ['nothing', undefined, 'missing'],
  ] as const)('is %s when Kibana publishes to %s', (_name, url, state) => {
    expect(checkWithUrl(url).state).toBe(state);
  });

  it('says what the recording proxy means, and how to switch back', () => {
    const { fix } = checkWithUrl('http://localhost:18444');

    expect(fix).toContain('recording proxy');
    expect(fix).toContain('https://localhost:18443');
  });

  it('asks for the distributor URL when Kibana publishes somewhere else', () => {
    expect(checkWithUrl('https://localhost:1').fix).toContain(
      'xpack.streams.distributor.url: "https://localhost:18443"'
    );
  });
});
