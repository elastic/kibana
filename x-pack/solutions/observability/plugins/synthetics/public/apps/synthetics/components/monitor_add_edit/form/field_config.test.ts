/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConfigKey, HttpAuthMethod, MonitorTypeEnum } from '../types';
import {
  CRON_PRIVATE_LOCATIONS_ONLY,
  FIELD,
  KERBEROS_NTLM_PRIVATE_LOCATIONS_ONLY,
  PROCESSORS_PRIVATE_LOCATIONS_ONLY,
} from './field_config';

jest.mock('../../../../../utils/kibana_service', () => ({
  kibanaService: { coreStart: { docLinks: { links: {} } } },
}));

describe('FIELD params validation', () => {
  const getValidator = (name: string): ((value: string) => unknown) => {
    const validate = FIELD()[ConfigKey.PARAMS]?.validation?.({} as never)?.validate;
    if (!validate || typeof validate === 'function' || !validate[name]) {
      throw new Error(`Expected a ${name} validator on the params field`);
    }
    return (value) => validate[name](value, {} as never);
  };
  const validParams = getValidator('validParams');
  const validParamNames = getValidator('validParamNames');

  it.each(['', '{}', '{"username":"elastic"}'])('accepts empty or object params: %s', (value) => {
    expect(validParams(value)).toBe(true);
    expect(validParamNames(value)).toBe(true);
  });

  it.each(['[]', '["secret"]'])('reports that params must be a JSON object: %s', (value) => {
    expect(validParams(value)).toBe('Parameters must be a JSON object');
  });

  it('reports malformed JSON as invalid', () => {
    expect(validParams('{invalid')).toBe('Invalid JSON format');
  });

  it.each(['{"":"orphan"}', '{"token":"a","token":"b"}'])(
    'reports missing or duplicate parameter names: %s',
    (value) => {
      expect(validParamNames(value)).toBe('Parameter names must be unique and cannot be empty');
    }
  );
});

describe('FIELD locations validation for Kerberos and NTLM', () => {
  const managedLocation = { id: 'eu-west-1', label: 'EU West', isServiceManaged: true };
  const privateLocation = { id: 'private-1', label: 'Private', isServiceManaged: false };

  const validate = (authType: HttpAuthMethod, locations: unknown[], isEnabled = true) => {
    const rules = FIELD()[ConfigKey.LOCATIONS]?.validation?.([
      MonitorTypeEnum.HTTP,
      authType,
      isEnabled,
    ])?.validate;
    if (!rules || typeof rules === 'function' || !rules.privateLocationsForHttpAuth) {
      throw new Error('Expected a privateLocationsForHttpAuth validator on the locations field');
    }
    return rules.privateLocationsForHttpAuth(locations, {} as never);
  };

  it.each([HttpAuthMethod.KERBEROS, HttpAuthMethod.NTLM])(
    'rejects an Elastic managed location with %s auth',
    (authType) => {
      expect(validate(authType, [privateLocation, managedLocation])).toBe(
        KERBEROS_NTLM_PRIVATE_LOCATIONS_ONLY
      );
    }
  );

  it.each([HttpAuthMethod.KERBEROS, HttpAuthMethod.NTLM])(
    'accepts private locations with %s auth',
    (authType) => {
      expect(validate(authType, [privateLocation])).toBe(true);
    }
  );

  it.each([HttpAuthMethod.NONE, HttpAuthMethod.BASIC])(
    'accepts Elastic managed locations with %s auth',
    (authType) => {
      expect(validate(authType, [managedLocation])).toBe(true);
    }
  );

  // A disabled monitor never runs, so existing ones on managed locations can still be saved.
  it.each([HttpAuthMethod.KERBEROS, HttpAuthMethod.NTLM])(
    'accepts an Elastic managed location with %s auth when the monitor is disabled',
    (authType) => {
      expect(validate(authType, [managedLocation], false)).toBe(true);
    }
  );
});

describe('FIELD locations validation for cron schedules', () => {
  const managedLocation = { id: 'eu-west-1', label: 'EU West', isServiceManaged: true };
  const privateLocation = { id: 'private-1', label: 'Private', isServiceManaged: false };

  it.each([
    ['0 9 * * *', [privateLocation, managedLocation], CRON_PRIVATE_LOCATIONS_ONLY],
    ['0 9 * * *', [privateLocation], true],
    // `null` is a cron schedule turned off in the form, `undefined` a monitor that never had one.
    [null, [managedLocation], true],
    [undefined, [managedLocation], true],
  ])('with cron %j and locations %j returns %j', (cron, locations, expected) => {
    const rules = FIELD()[ConfigKey.LOCATIONS]?.validation?.([
      MonitorTypeEnum.HTTP,
      HttpAuthMethod.NONE,
      true,
      cron,
    ])?.validate;
    if (!rules || typeof rules === 'function' || !rules.privateLocationsForCron) {
      throw new Error('Expected a privateLocationsForCron validator on the locations field');
    }
    expect(rules.privateLocationsForCron(locations, {} as never)).toBe(expected);
  });
});

describe('FIELD Kerberos realm', () => {
  // Uncontrolled fields only show their error text through `errors[fieldKey]`, which does not
  // resolve a nested key such as `kerberos.realm`, so the field must be controlled.
  it('is required and controlled so its error message renders', () => {
    expect(FIELD()['kerberos.realm']).toMatchObject({ required: true, controlled: true });
  });

  it.each([
    [true, true],
    [undefined, true],
    [false, false],
  ])('with the monitor enabled=%s, required rule is %s', (isEnabled, required) => {
    const rules = FIELD()['kerberos.realm']?.validation?.([HttpAuthMethod.KERBEROS, isEnabled]);
    expect(rules).toMatchObject({ required });
  });
});

describe('FIELD timeout validation', () => {
  const validTimeout = (schedule: Record<string, string>, value: number) => {
    const validate = FIELD()[ConfigKey.TIMEOUT]?.validation?.([schedule])?.validate;
    if (!validate || typeof validate === 'function' || !validate.validTimeout) {
      throw new Error('Expected a validTimeout validator on the timeout field');
    }
    return validate.validTimeout(value, {} as never);
  };

  it('rejects a timeout longer than the frequency', () => {
    expect(validTimeout({ number: '3', unit: 'm' }, 300)).toBe(
      'Timeout must be less than the monitor frequency.'
    );
  });

  it('does not compare against the fallback frequency of a cron schedule', () => {
    expect(validTimeout({ number: '3', unit: 'm', cron: '0 9 * * *', timezone: 'UTC' }, 300)).toBe(
      true
    );
  });
});

describe('FIELD processors validation', () => {
  const managedLocation = { id: 'eu-west-1', label: 'EU West', isServiceManaged: true };
  const privateLocation = { id: 'private-1', label: 'Private', isServiceManaged: false };
  const validProcessorJson = '[{"add_fields":{"target":"","fields":{"env":"prod"}}}]';

  const getProcessorsValidator = (name: string, locations: unknown[] = [privateLocation]) => {
    const rules = FIELD()[ConfigKey.PROCESSORS]?.validation?.([locations])?.validate;
    if (!rules || typeof rules === 'function' || !rules[name]) {
      throw new Error(`Expected a ${name} validator on the processors field`);
    }
    return (value: unknown) => rules[name](value, {} as never);
  };

  it.each(['', '[]', validProcessorJson])('accepts empty or valid processor array: %s', (value) => {
    expect(getProcessorsValidator('validProcessors')(value)).toBe(true);
  });

  it('reports malformed JSON as invalid', () => {
    expect(getProcessorsValidator('validProcessors')('{invalid')).toBe('Invalid JSON format');
  });

  it.each(['{}', '["add_fields"]', '[123]'])(
    'reports non-array or non-object entries as invalid: %s',
    (value) => {
      expect(getProcessorsValidator('validProcessors')(value)).toBe(
        'Processors must be a JSON array of processor objects'
      );
    }
  );

  it('rejects configured processors when an Elastic managed location is selected', () => {
    expect(
      getProcessorsValidator('privateLocationsOnly', [privateLocation, managedLocation])(
        validProcessorJson
      )
    ).toBe(PROCESSORS_PRIVATE_LOCATIONS_ONLY);
    expect(
      getProcessorsValidator('privateLocationsOnly', [privateLocation])(validProcessorJson)
    ).toBe(true);
    expect(getProcessorsValidator('privateLocationsOnly', [managedLocation])('')).toBe(true);
    expect(getProcessorsValidator('privateLocationsOnly', [managedLocation])('[]')).toBe(true);
  });

  it.each([
    [validProcessorJson, [privateLocation, managedLocation], PROCESSORS_PRIVATE_LOCATIONS_ONLY],
    [validProcessorJson, [privateLocation], true],
    ['', [managedLocation], true],
    ['[]', [managedLocation], true],
    [undefined, [managedLocation], true],
  ])(
    'locations validator with processors %j and locations %j returns %j',
    (processors, locations, expected) => {
      const rules = FIELD()[ConfigKey.LOCATIONS]?.validation?.([
        MonitorTypeEnum.HTTP,
        HttpAuthMethod.NONE,
        true,
        undefined,
        processors,
      ])?.validate;
      if (!rules || typeof rules === 'function' || !rules.privateLocationsForProcessors) {
        throw new Error(
          'Expected a privateLocationsForProcessors validator on the locations field'
        );
      }
      expect(rules.privateLocationsForProcessors(locations, {} as never)).toBe(expected);
    }
  );
});
