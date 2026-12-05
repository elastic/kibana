/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('./send_email', () => {
  const actual = jest.requireActual('./send_email');
  return {
    ...actual,
    sendEmail: jest.fn(),
  };
});

import type { Logger } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import { actionsConfigMock } from '@kbn/actions-plugin/server/actions_config.mock';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import type { ActionsConfigurationUtilities } from '@kbn/actions-plugin/server/actions_config';
import { getActionsConfigurationUtilities } from '@kbn/actions-plugin/server/actions_config';
import { configSchema as actionsConfigSchema } from '@kbn/actions-plugin/server/config';
import {
  NOTIFICATIONS_REQUESTER_ID,
  validateConfig,
  validateConnector,
  validateParams,
  validateSecrets,
  WORKFLOWS_NOTIFICATION_REQUESTER_ID,
} from '@kbn/actions-plugin/server/lib';

import {
  type ActionTypeExecutorOptions,
  ConnectorUsageCollector,
} from '@kbn/actions-plugin/server/types';
import { sendEmail } from './send_email';
import type { EmailConnectorType, EmailConnectorTypeExecutorOptions } from '.';
import type {
  ActionParamsType,
  ConnectorTypeConfigType,
  ConnectorTypeSecretsType,
} from '@kbn/connector-schemas/email';
import { getConnectorType, ELASTIC_CLOUD_TRIAL_SUBJECT_PREFIX } from '.';
import type { ValidateEmailAddressesOptions } from '@kbn/actions-plugin/common';
import { ActionExecutionSourceType } from '@kbn/actions-plugin/server/types';
import { AdditionalEmailServices } from '../../../common';
import { serviceParamValueToKbnSettingMap } from '@kbn/connector-schemas/email';
import type { ActionsConfig } from '@kbn/actions-plugin/server/config';

const sendEmailMock = sendEmail as jest.Mock;

const services = actionsMock.createServices();
const mockedLogger: jest.Mocked<Logger> = loggerMock.create();

let connectorType: EmailConnectorType;
let configurationUtilities: jest.Mocked<ActionsConfigurationUtilities>;

const getConfig = (overrides?: {}) => ({
  service: 'gmail',
  from: 'bob@example.com',
  host: null,
  port: null,
  secure: false,
  hasAuth: true,
  tenantId: null,
  clientId: null,
  oauthTokenUrl: null,
  ...overrides,
});

beforeEach(() => {
  jest.resetAllMocks();
  configurationUtilities = actionsConfigMock.create();
  connectorType = getConnectorType({});
});

describe('connector registration', () => {
  test('returns connector type', () => {
    expect(connectorType.id).toEqual('.email');
    expect(connectorType.name).toEqual('Email');
  });
});

describe('config validation', () => {
  test('config validation succeeds when config is valid for nodemailer well known service', () => {
    const config: Record<string, unknown> = {
      service: 'gmail',
      from: 'bob@example.com',
      hasAuth: true,
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual({
      ...config,
      host: null,
      port: null,
      secure: null,
      clientId: null,
      tenantId: null,
      oauthTokenUrl: null,
    });
  });

  test(`config validation succeeds when config is valid and defaults to 'other' when service is undefined`, () => {
    const config: Record<string, unknown> = {
      from: 'bob@example.com',
      host: 'elastic.co',
      port: 8080,
      hasAuth: true,
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual({
      ...config,
      service: 'other',
      secure: null,
      clientId: null,
      tenantId: null,
      oauthTokenUrl: null,
    });
  });

  test(`config validation succeeds when config is valid and service requires custom host/port value`, () => {
    const config: Record<string, unknown> = {
      service: 'other',
      from: 'bob@example.com',
      host: 'elastic.co',
      port: 8080,
      hasAuth: true,
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual({
      ...config,
      secure: null,
      clientId: null,
      tenantId: null,
      oauthTokenUrl: null,
    });
  });

  test(`config validation succeeds when config is valid and service is exchange_server`, () => {
    const config: Record<string, unknown> = {
      service: 'exchange_server',
      from: 'bob@example.com',
      clientId: '123456',
      tenantId: '12345778',
      hasAuth: true,
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual({
      ...config,
      secure: null,
      host: null,
      port: null,
      oauthTokenUrl: null,
    });
  });

  test(`config validation succeeds when config is valid and service is elastic_cloud`, () => {
    const config: Record<string, unknown> = {
      service: 'elastic_cloud',
      from: 'bob@example.com',
      hasAuth: true,
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual({
      ...config,
      host: null,
      port: null,
      secure: null,
      clientId: null,
      tenantId: null,
      oauthTokenUrl: null,
    });
  });

  test('config validation succeeds when HTML is explicitly allowed for non-Elastic Cloud service', () => {
    const config: Record<string, unknown> = {
      service: 'gmail',
      from: 'bob@example.com',
      hasAuth: true,
      allowHtml: true,
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual({
      ...config,
      host: null,
      port: null,
      secure: null,
      clientId: null,
      tenantId: null,
      oauthTokenUrl: null,
    });
  });

  test('config validation fails when HTML is allowed for elastic_cloud service', () => {
    const config: Record<string, unknown> = {
      service: 'elastic_cloud',
      from: 'bob@example.com',
      hasAuth: true,
      allowHtml: true,
    };

    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [allowHtml]: cannot be true when [service] is \\"elastic_cloud\\""`
    );
  });

  test('config validation fails when config is not valid', () => {
    const baseConfig: Record<string, unknown> = {
      from: 'bob@example.com',
    };

    // empty object
    expect(() => {
      validateConfig(connectorType, {}, { configurationUtilities });
    }).toThrowErrorMatchingInlineSnapshot(`
      "error validating connector type config: ✖ Invalid input: expected string, received undefined
        → at from"
    `);

    // no service or host/port
    expect(() => {
      validateConfig(connectorType, baseConfig, { configurationUtilities });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [host]/[port] is required"`
    );

    // host but no port
    expect(() => {
      validateConfig(
        connectorType,
        { ...baseConfig, host: 'elastic.co' },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [port] is required"`
    );

    // port but no host
    expect(() => {
      validateConfig(connectorType, { ...baseConfig, port: 8080 }, { configurationUtilities });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [host] is required"`
    );

    // invalid service
    expect(() => {
      validateConfig(
        connectorType,
        {
          ...baseConfig,
          service: 'bad-nodemailer-service',
        },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [service] value 'bad-nodemailer-service' is not valid"`
    );

    // invalid exchange_server no clientId and no tenantId
    expect(() => {
      validateConfig(
        connectorType,
        {
          ...baseConfig,
          service: 'exchange_server',
        },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [clientId]/[tenantId] is required"`
    );

    // invalid exchange_server no clientId
    expect(() => {
      validateConfig(
        connectorType,
        {
          ...baseConfig,
          service: 'exchange_server',
          tenantId: '342342342',
        },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [clientId] is required"`
    );

    // invalid exchange_server no tenantId
    expect(() => {
      validateConfig(
        connectorType,
        {
          ...baseConfig,
          service: 'exchange_server',
          clientId: '12345667',
        },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [tenantId] is required"`
    );
  });

  // nodemailer supports a service named 'AOL' that maps to the host below
  const NODEMAILER_AOL_SERVICE = 'AOL';
  const NODEMAILER_AOL_SERVICE_HOST = 'smtp.aol.com';

  test('config validation handles email host in allowedHosts', () => {
    const configUtils = {
      ...actionsConfigMock.create(),
      isHostnameAllowed: (hostname: string) => hostname === NODEMAILER_AOL_SERVICE_HOST,
    };
    const baseConfig = {
      from: 'bob@example.com',
    };
    const allowedHosts1 = {
      ...baseConfig,
      service: NODEMAILER_AOL_SERVICE,
    };
    const allowedHosts2 = {
      ...baseConfig,
      host: NODEMAILER_AOL_SERVICE_HOST,
      port: 42,
    };
    const notAllowedHosts1 = {
      ...baseConfig,
      service: 'gmail',
    };

    const notAllowedHosts2 = {
      ...baseConfig,
      host: 'smtp.gmail.com',
      port: 42,
    };

    const validatedConfig1 = validateConfig(connectorType, allowedHosts1, {
      configurationUtilities: configUtils,
    });
    expect(validatedConfig1.service).toEqual(allowedHosts1.service);
    expect(validatedConfig1.from).toEqual(allowedHosts1.from);

    const validatedConfig2 = validateConfig(connectorType, allowedHosts2, {
      configurationUtilities: configUtils,
    });
    expect(validatedConfig2.host).toEqual(allowedHosts2.host);
    expect(validatedConfig2.port).toEqual(allowedHosts2.port);
    expect(validatedConfig2.from).toEqual(allowedHosts2.from);

    expect(() => {
      validateConfig(connectorType, notAllowedHosts1, {
        configurationUtilities: configUtils,
      });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [service] value 'gmail' resolves to host 'smtp.gmail.com' which is not in the allowedHosts configuration"`
    );

    expect(() => {
      validateConfig(connectorType, notAllowedHosts2, { configurationUtilities: configUtils });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [host] value 'smtp.gmail.com' is not in the allowedHosts configuration"`
    );
  });

  test('config validation handles oauthTokenUrl in allowedHosts', () => {
    const configUtilsAny = getActionsConfigUtils({});
    const configUtilsSmtp = getActionsConfigUtils({
      allowedHosts: ['smtp.example.com'],
    });
    const configUtilsSmtpAuth = getActionsConfigUtils({
      allowedHosts: ['smtp.example.com', 'auth.example.com'],
    });

    const config = getConfig({
      service: undefined,
      host: 'smtp.example.com',
      port: 35,
      oauthTokenUrl: 'http://auth.example.com',
    });

    expect(
      validateConfig(connectorType, config, { configurationUtilities: configUtilsAny })
    ).toBeTruthy();

    expect(
      validateConfig(connectorType, config, { configurationUtilities: configUtilsSmtpAuth })
    ).toBeTruthy();

    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities: configUtilsSmtp });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [oauthTokenUrl]: host name value for 'http://auth.example.com' is not in the allowedHosts configuration"`
    );
  });

  test('config validation succeeds when Amazon SES uses a custom host', () => {
    const config: Record<string, unknown> = {
      service: 'ses',
      from: 'bob@example.com',
      host: 'email-smtp.eu-west-1.amazonaws.com',
      port: 465,
      secure: true,
      hasAuth: true,
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual({
      ...config,
      clientId: null,
      tenantId: null,
      oauthTokenUrl: null,
    });
  });

  test('config validation fails when Amazon SES has a custom host but no port', () => {
    expect(() => {
      validateConfig(
        connectorType,
        {
          service: 'ses',
          from: 'bob@example.com',
          host: 'email-smtp.eu-west-1.amazonaws.com',
          hasAuth: true,
        },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [port] is required"`
    );
  });

  test('config validation fails when Amazon SES custom host is not in allowedHosts', () => {
    const configUtils = {
      ...actionsConfigMock.create(),
      isHostnameAllowed: (hostname: string) =>
        hostname === 'email-smtp.us-east-1.amazonaws.com',
    };
    expect(() => {
      validateConfig(
        connectorType,
        {
          service: 'ses',
          from: 'bob@example.com',
          host: 'email-smtp.eu-west-1.amazonaws.com',
          port: 465,
          secure: true,
          hasAuth: true,
        },
        { configurationUtilities: configUtils }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [host] value 'email-smtp.eu-west-1.amazonaws.com' is not in the allowedHosts configuration"`
    );
  });

  test('config validation fails when Amazon SES custom host is not an SES endpoint', () => {
    expect(() => {
      validateConfig(
        connectorType,
        {
          service: 'ses',
          from: 'bob@example.com',
          host: 'smtp.example.com',
          port: 465,
          secure: true,
          hasAuth: true,
        },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [host] value 'smtp.example.com' is not an Amazon SES SMTP endpoint"`
    );
  });

  test('config validation succeeds when Amazon SES uses a FIPS host', () => {
    const config: Record<string, unknown> = {
      service: 'ses',
      from: 'bob@example.com',
      host: 'email-smtp-fips.us-east-1.amazonaws.com',
      port: 465,
      secure: true,
      hasAuth: true,
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual({
      ...config,
      clientId: null,
      tenantId: null,
      oauthTokenUrl: null,
    });
  });

  test('config validation succeeds when Amazon SES uses a dual-stack FIPS host', () => {
    const config: Record<string, unknown> = {
      service: 'ses',
      from: 'bob@example.com',
      host: 'email-smtp-fips.us-east-1.api.aws',
      port: 465,
      secure: true,
      hasAuth: true,
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual({
      ...config,
      clientId: null,
      tenantId: null,
      oauthTokenUrl: null,
    });
  });

  test('config validation succeeds when Amazon SES uses a dual-stack host', () => {
    const config: Record<string, unknown> = {
      service: 'ses',
      from: 'bob@example.com',
      host: 'email-smtp.us-east-1.api.aws',
      port: 465,
      secure: true,
      hasAuth: true,
    };
    expect(validateConfig(connectorType, config, { configurationUtilities })).toEqual({
      ...config,
      clientId: null,
      tenantId: null,
      oauthTokenUrl: null,
    });
  });

  test('config validation for emails calls validateEmailAddresses', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.validateEmailAddresses.mockImplementation(validateEmailAddressesImpl);

    expect(() => {
      validateConfig(
        connectorType,
        {
          from: 'badmail',
          service: 'gmail',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [from]: stub for actual message"`
    );
    expect(configUtils.validateEmailAddresses).toHaveBeenNthCalledWith(1, ['badmail'], {
      isSender: true,
    });
  });
});

describe('secrets validation', () => {
  test('secrets validation succeeds when secrets is valid for Basic Auth', () => {
    const secrets: Record<string, unknown> = {
      user: 'bob',
      password: 'supersecret',
    };
    expect(validateSecrets(connectorType, secrets, { configurationUtilities })).toEqual({
      ...secrets,
      clientSecret: null,
    });
  });

  test('secrets validation succeeds when secrets props are null/undefined', () => {
    const secrets: Record<string, unknown> = {
      user: null,
      password: null,
      clientSecret: null,
    };
    expect(validateSecrets(connectorType, {}, { configurationUtilities })).toEqual(secrets);
    expect(validateSecrets(connectorType, { user: null }, { configurationUtilities })).toEqual(
      secrets
    );
    expect(validateSecrets(connectorType, { password: null }, { configurationUtilities })).toEqual(
      secrets
    );
  });

  test('secrets validation succeeds when secrets is valid for OAuth 2.0 Client Credentials', () => {
    const secrets: Record<string, unknown> = {
      clientSecret: '12345678',
    };
    expect(validateSecrets(connectorType, secrets, { configurationUtilities })).toEqual({
      ...secrets,
      user: null,
      password: null,
    });
  });
});

describe('connector validation: secrets with config', () => {
  test('connector validation succeeds when username/password was populated for hasAuth true', () => {
    const secrets: Record<string, unknown> = {
      user: 'bob',
      password: 'supersecret',
    };
    const config: Record<string, unknown> = {
      hasAuth: true,
    };
    expect(validateConnector(connectorType, { config, secrets })).toBeNull();
  });

  test('connector validation succeeds when username/password not filled for hasAuth false', () => {
    const secrets: Record<string, unknown> = {
      user: null,
      password: null,
      clientSecret: null,
    };
    const config: Record<string, unknown> = {
      hasAuth: false,
    };
    expect(validateConnector(connectorType, { config, secrets })).toBeNull();
    expect(validateConnector(connectorType, { config, secrets: {} })).toBeNull();
    expect(validateConnector(connectorType, { config, secrets: { user: null } })).toBeNull();
    expect(validateConnector(connectorType, { config, secrets: { password: null } })).toBeNull();
  });

  test('connector validation fails when username/password was populated for hasAuth true', () => {
    const secrets: Record<string, unknown> = {
      password: null,
      user: null,
    };
    const config: Record<string, unknown> = {
      hasAuth: true,
    };
    // invalid user
    expect(() => {
      validateConnector(connectorType, { config, secrets });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating action type connector: [user] is required"`
    );
  });

  test('connector validation succeeds when service is exchange_server and clientSecret is populated', () => {
    const secrets: Record<string, unknown> = {
      clientSecret: '12345678',
    };
    const config: Record<string, unknown> = {
      service: 'exchange_server',
    };
    expect(validateConnector(connectorType, { config, secrets })).toBeNull();
  });

  test('connector validation fails when service is exchange_server and clientSecret is not populated', () => {
    const secrets: Record<string, unknown> = {
      clientSecret: null,
    };
    const config: Record<string, unknown> = {
      service: 'exchange_server',
    };
    // invalid user
    expect(() => {
      validateConnector(connectorType, { config, secrets });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating action type connector: [clientSecret] is required"`
    );
  });
});

describe('params validation', () => {
  test('params validation succeeds when params is valid', () => {
    const params: Record<string, unknown> = {
      to: ['bob@example.com'],
      subject: 'this is a test',
      message: 'this is the message',
    };
    expect(validateParams(connectorType, params, { configurationUtilities }))
      .toMatchInlineSnapshot(`
      Object {
        "bcc": Array [],
        "cc": Array [],
        "kibanaFooterLink": Object {
          "path": "/",
          "text": "Go to Elastic",
        },
        "message": "this is the message",
        "messageHTML": null,
        "subject": "this is a test",
        "to": Array [
          "bob@example.com",
        ],
      }
    `);
  });

  test('params validation fails when params is not valid', () => {
    // empty object
    expect(() => {
      validateParams(connectorType, {}, { configurationUtilities });
    }).toThrowErrorMatchingInlineSnapshot(`
      "error validating action params: ✖ Invalid input: expected string, received undefined
        → at subject
      ✖ Invalid input: expected string, received undefined
        → at message"
    `);
  });

  test('params validation fails when no recipients are provided', () => {
    expect(() => {
      validateParams(
        connectorType,
        {
          to: [],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating action params: At least one entry in [to], [cc], or [bcc] is required"`
    );
  });

  test('params validation fails when recipients only contain empty/whitespace strings', () => {
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['', ' '],
          cc: [''],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating action params: At least one entry in [to], [cc], or [bcc] is required"`
    );
  });

  test('params validation fails when email has invalid format (leading hyphen in local part)', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['-user@example.com'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrow(/not valid emails/);
  });

  test('params validation fails when email has invalid format (leading hyphen in domain)', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['user@-example.com'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrow(/not valid emails/);
  });

  test('params validation fails when email has invalid format (trailing hyphen in domain)', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['user@example-.com'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrow(/not valid emails/);
  });

  test('params validation fails when email starts with @ sign', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['@something@example.com'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrow(/not valid emails/);
  });

  test('params validation fails when email has double @ sign', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['user@@example.com'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrow(/not valid emails/);
  });

  test('params validation fails when email has double dots in domain', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['user@example..com'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrow(/not valid emails/);
  });

  test('params validation fails when email has space in domain', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['user@exam ple.com'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrow(/not valid emails/);
  });

  test('params validation accepts email with single-label domain (on-prem MTA)', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['user@localhost'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).not.toThrow();
  });

  test('params validation fails when email has path traversal characters', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['../etc/passwd@example.com'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrow(/not valid emails/);
  });

  test('params validation succeeds for valid email with hyphens and subdomains', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['first-last@my-domain.example.com'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).not.toThrow();
  });

  test('params validation succeeds for RFC 5322 quoted local part', () => {
    const configUtils = getActionsConfigUtils({});
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['"quoted"@example.com'],
          cc: [],
          bcc: [],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).not.toThrow();
  });

  test('params validation for emails calls validateEmailAddresses', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.validateEmailAddresses.mockImplementation(validateEmailAddressesImpl);

    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['to@example.com'],
          cc: ['cc@example.com'],
          bcc: ['bcc@example.com'],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating action params: [to/cc/bcc]: stub for actual message"`
    );

    const allEmails = ['to@example.com', 'cc@example.com', 'bcc@example.com'];
    expect(configUtils.validateEmailAddresses).toHaveBeenNthCalledWith(1, allEmails, {
      treatMustacheTemplatesAsValid: true,
    });
  });

  test('doesnt throws if both host and port do not match AWS SES config', () => {
    expect(() => {
      validateConfig(
        connectorType,
        getConfig({
          service: AdditionalEmailServices.AWS_SES,
          host: 'wrong-host',
          port: 123,
          secure: true,
        }),
        { configurationUtilities }
      );
    }).not.toThrow();
  });

  test('error when using a service that is not enabled', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.getEnabledEmailServices = jest
      .fn()
      .mockReturnValue([
        serviceParamValueToKbnSettingMap.gmail,
        serviceParamValueToKbnSettingMap.elastic_cloud,
      ]);

    expect(() =>
      validateConfig(
        connectorType,
        getConfig({
          service: 'other',
          host: 'wrong-host',
          port: 123,
          secure: true,
        }),
        { configurationUtilities: configUtils }
      )
    ).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [service]: \\"other\\" is not in the list of enabled email services: google-mail,elastic-cloud"`
    );
  });

  test('no error using enabled services = *', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.getEnabledEmailServices = jest.fn().mockReturnValue(['*']);

    expect(() =>
      validateConfig(
        connectorType,
        getConfig({
          service: 'other',
          host: 'wrong-host',
          port: 123,
          secure: true,
        }),
        { configurationUtilities: configUtils }
      )
    ).not.toThrow();
  });

  test('does not throw when fetching service enabled in config', () => {
    const configUtils = actionsConfigMock.create();
    configUtils.getEnabledEmailServices = jest
      .fn()
      .mockReturnValue([serviceParamValueToKbnSettingMap.elastic_cloud]);

    expect(() =>
      validateConfig(
        connectorType,
        getConfig({
          service: 'elastic_cloud',
          host: 'dockerhost',
          port: 10025,
          hasAuth: false,
        }),
        { configurationUtilities: configUtils }
      )
    ).not.toThrow();
  });

  test('throws for too long "to" address ', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.validateEmailAddresses.mockImplementation(validateEmailAddressesImpl);

    const longEmailAddress = 'a'.repeat(513 - '@example.com'.length) + '@example.com';

    expect(() => {
      validateParams(
        connectorType,
        {
          to: [longEmailAddress],
          cc: ['cc@example.com'],
          bcc: ['bcc@example.com'],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrowErrorMatchingInlineSnapshot(`
      "error validating action params: ✖ Too big: expected string to have <=512 characters
        → at to[0]"
    `);
  });
  test('throws for too long "cc" address ', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.validateEmailAddresses.mockImplementation(validateEmailAddressesImpl);

    const longEmailAddress = 'a'.repeat(513 - '@example.com'.length) + '@example.com';

    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['to@example.com'],
          cc: [longEmailAddress],
          bcc: ['bcc@example.com'],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrowErrorMatchingInlineSnapshot(`
      "error validating action params: ✖ Too big: expected string to have <=512 characters
        → at cc[0]"
    `);
  });
  test('throws for too long "bcc" address ', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.validateEmailAddresses.mockImplementation(validateEmailAddressesImpl);

    const longEmailAddress = 'a'.repeat(513 - '@example.com'.length) + '@example.com';

    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['to@example.com'],
          cc: ['cc@example.com'],
          bcc: [longEmailAddress],
          subject: 'this is a test',
          message: 'this is the message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrowErrorMatchingInlineSnapshot(`
      "error validating action params: ✖ Too big: expected string to have <=512 characters
        → at bcc[0]"
    `);
  });

  test('params validation succeeds with valid replyTo', async () => {
    const params: Record<string, unknown> = {
      to: ['bob@example.com'],
      replyTo: ['reply@example.com'],
      subject: 'this is a test',
      message: 'this is the message',
    };
    expect(validateParams(connectorType, params, { configurationUtilities }))
      .toMatchInlineSnapshot(`
      Object {
        "bcc": Array [],
        "cc": Array [],
        "kibanaFooterLink": Object {
          "path": "/",
          "text": "Go to Elastic",
        },
        "message": "this is the message",
        "messageHTML": null,
        "replyTo": Array [
          "reply@example.com",
        ],
        "subject": "this is a test",
        "to": Array [
          "bob@example.com",
        ],
      }
    `);
  });

  test('params validation fails with invalid replyTo', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.validateEmailAddresses.mockImplementation(validateEmailAddressesImpl);
    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['to@example.com'],
          cc: ['cc@example.com'],
          bcc: ['bcc@example.com'],
          replyTo: ['badmail'],
          subject: 'test',
          message: 'msg',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating action params: [to/cc/bcc/replyTo]: stub for actual message"`
    );
    const allEmails = ['to@example.com', 'cc@example.com', 'bcc@example.com', 'badmail'];
    expect(configUtils.validateEmailAddresses).toHaveBeenCalledWith(allEmails, {
      treatMustacheTemplatesAsValid: true,
    });
  });

  test('throws for too long "replyTo" address', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.validateEmailAddresses.mockImplementation(validateEmailAddressesImpl);
    const longReplyToEmail = 'a'.repeat(513 - '@example.com'.length) + '@example.com';

    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['bob@example.com'],
          replyTo: [longReplyToEmail],
          subject: 'this is a test',
          message: 'this is a message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrowErrorMatchingInlineSnapshot(`
      "error validating action params: ✖ Too big: expected string to have <=512 characters
        → at replyTo[0]"
    `);
  });

  test('throws for more than 10 "replyTo" addresses', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.validateEmailAddresses.mockImplementation(validateEmailAddressesImpl);
    const replyToAddresses = Array.from({ length: 11 }, (_, i) => `reply${i}@example.com`);

    expect(() => {
      validateParams(
        connectorType,
        {
          to: ['bob@example.com'],
          replyTo: replyToAddresses,
          subject: 'this is a test',
          message: 'this is a message',
        },
        { configurationUtilities: configUtils }
      );
    }).toThrowErrorMatchingInlineSnapshot(`
      "error validating action params: ✖ Too big: expected array to have <=10 items
        → at replyTo"
    `);
  });
});

describe('execute()', () => {
  const config: ConnectorTypeConfigType = {
    service: '__json',
    host: 'a host',
    port: 42,
    secure: true,
    from: 'bob@example.com',
    hasAuth: true,
    clientId: null,
    tenantId: null,
    oauthTokenUrl: null,
  };
  const secrets: ConnectorTypeSecretsType = {
    user: 'bob',
    password: 'supersecret',
    clientSecret: null,
  };
  const params: ActionParamsType = {
    to: ['jim@example.com'],
    cc: ['james@example.com'],
    bcc: ['jimmy@example.com'],
    subject: 'the subject',
    message: 'a message to you',
    messageHTML: null,
    kibanaFooterLink: {
      path: '/',
      text: 'Go to Elastic',
    },
  };
  const connectorUsageCollector = new ConnectorUsageCollector({
    logger: mockedLogger,
    connectorId: 'test-connector-id',
  });

  const actionId = 'some-id';
  const executorOptions: EmailConnectorTypeExecutorOptions = {
    actionId,
    config,
    params,
    secrets,
    services,
    configurationUtilities: actionsConfigMock.create(),
    logger: mockedLogger,
    connectorUsageCollector,
  };

  beforeEach(() => {
    executorOptions.configurationUtilities = actionsConfigMock.create();
  });

  test('ensure parameters are as expected', async () => {
    sendEmailMock.mockReset();
    const result = await connectorType.executor(executorOptions);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "data": undefined,
        "status": "ok",
      }
    `);
    delete sendEmailMock.mock.calls[0][1].configurationUtilities;
    expect(sendEmailMock.mock.calls[0][1]).toMatchInlineSnapshot(`
      Object {
        "attachments": undefined,
        "connectorId": "some-id",
        "content": Object {
          "message": "a message to you

      ---

      This message was sent by Elastic.",
          "messageHTML": null,
          "subject": "the subject",
        },
        "hasAuth": true,
        "routing": Object {
          "bcc": Array [
            "jimmy@example.com",
          ],
          "cc": Array [
            "james@example.com",
          ],
          "from": "bob@example.com",
          "to": Array [
            "jim@example.com",
          ],
        },
        "transport": Object {
          "password": "supersecret",
          "service": "__json",
          "user": "bob",
        },
      }
    `);
  });

  test('ensure parameters are as expected when replyTo provided', async () => {
    sendEmailMock.mockReset();

    const execOptionsWithReplyTo = {
      ...executorOptions,
      params: {
        ...executorOptions.params,
        replyTo: ['replyTo@example.com'],
      },
    };

    const result = await connectorType.executor(execOptionsWithReplyTo);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "data": undefined,
        "status": "ok",
      }
    `);
    delete sendEmailMock.mock.calls[0][1].configurationUtilities;
    expect(sendEmailMock.mock.calls[0][1]).toMatchInlineSnapshot(`
      Object {
        "attachments": undefined,
        "connectorId": "some-id",
        "content": Object {
          "message": "a message to you

      ---

      This message was sent by Elastic.",
          "messageHTML": null,
          "subject": "the subject",
        },
        "hasAuth": true,
        "routing": Object {
          "bcc": Array [
            "jimmy@example.com",
          ],
          "cc": Array [
            "james@example.com",
          ],
          "from": "bob@example.com",
          "replyTo": Array [
            "replyTo@example.com",
          ],
          "to": Array [
            "jim@example.com",
          ],
        },
        "transport": Object {
          "password": "supersecret",
          "service": "__json",
          "user": "bob",
        },
      }
    `);
  });

  test('ensure subject and message pass through using HTTP_REQUEST and __json service', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTTP = {
      ...executorOptions,
      source: { type: ActionExecutionSourceType.HTTP_REQUEST, source: null },
    };

    await connectorType.executor(executorOptionsWithHTTP);
    const emailSent = sendEmailMock.mock.calls[0][1];
    expect(emailSent.content.subject).toBe('the subject');
    expect(emailSent.content.message).toBe(
      'a message to you\n\n---\n\nThis message was sent by Elastic.'
    );
    expect(emailSent.content.messageHTML).toBe(null);
  });

  test('ensure fixed subject and message and no footer using HTTP_REQUEST', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTTP = {
      ...executorOptions,
      params: {
        ...executorOptions.params,
        kibanaFooterLink: {
          path: '/some-url',
          text: 'Click this link',
        },
      },
      config: { ...executorOptions.config, service: 'gmail' },
      source: { type: ActionExecutionSourceType.HTTP_REQUEST, source: null },
    };

    await connectorType.executor(executorOptionsWithHTTP);
    const emailSent = sendEmailMock.mock.calls[0][1];
    expect(emailSent.content.subject).toBe('This is a test email from Kibana');
    expect(emailSent.content.message).toBe('This is a test email from Kibana');
    expect(emailSent.content.messageHTML).toBe(null);
  });

  test('ensure fixed messageHTML using HTTP_REQUEST', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTTP: ActionTypeExecutorOptions<
      ConnectorTypeConfigType,
      ConnectorTypeSecretsType,
      ActionParamsType
    > = {
      ...executorOptions,
      params: { ...executorOptions.params, messageHTML: 'this html should be replaced' },
      config: { ...executorOptions.config, service: 'gmail', allowHtml: true },
      source: { type: ActionExecutionSourceType.HTTP_REQUEST, source: null },
    };

    const result = await connectorType.executor(executorOptionsWithHTTP);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "data": undefined,
        "status": "ok",
      }
    `);

    delete sendEmailMock.mock.calls[0][1].configurationUtilities;
    expect(sendEmailMock.mock.calls[0][1]).toMatchInlineSnapshot(`
      Object {
        "attachments": undefined,
        "connectorId": "some-id",
        "content": Object {
          "message": "This is a test email from Kibana",
          "messageHTML": "This is a test email from Kibana",
          "subject": "This is a test email from Kibana",
        },
        "hasAuth": true,
        "routing": Object {
          "bcc": Array [
            "jimmy@example.com",
          ],
          "cc": Array [
            "james@example.com",
          ],
          "from": "bob@example.com",
          "to": Array [
            "jim@example.com",
          ],
        },
        "transport": Object {
          "password": "supersecret",
          "service": "gmail",
          "user": "bob",
        },
      }
    `);
  });

  test('ensure parameters are as expected with HTML message from trusted notifications source', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      source: {
        type: ActionExecutionSourceType.NOTIFICATION,
        source: { requesterId: NOTIFICATIONS_REQUESTER_ID, connectorId: actionId },
      },
      params: {
        ...executorOptions.params,
        messageHTML: '<html><body><span>My HTML message</span></body></html>',
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "data": undefined,
        "status": "ok",
      }
    `);

    delete sendEmailMock.mock.calls[0][1].configurationUtilities;
    expect(sendEmailMock.mock.calls[0][1]).toMatchInlineSnapshot(`
      Object {
        "attachments": undefined,
        "connectorId": "some-id",
        "content": Object {
          "message": "a message to you

      ---

      This message was sent by Elastic.",
          "messageHTML": "<html><body><span>My HTML message</span></body></html>",
          "subject": "the subject",
        },
        "hasAuth": true,
        "routing": Object {
          "bcc": Array [
            "jimmy@example.com",
          ],
          "cc": Array [
            "james@example.com",
          ],
          "from": "bob@example.com",
          "to": Array [
            "jim@example.com",
          ],
        },
        "transport": Object {
          "password": "supersecret",
          "service": "__json",
          "user": "bob",
        },
      }
    `);
  });

  test('ensure parameters are as expected with HTML message from serialized notifications source', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      source: { type: ActionExecutionSourceType.NOTIFICATION, source: null },
      params: {
        ...executorOptions.params,
        messageHTML: '<html><body><span>My HTML message</span></body></html>',
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "data": undefined,
        "status": "ok",
      }
    `);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });

  test('ensure parameters are as expected with HTML message when connector allows HTML', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      config: {
        ...executorOptions.config,
        allowHtml: true,
      },
      source: { type: ActionExecutionSourceType.BACKGROUND_TASK, source: null },
      params: {
        ...executorOptions.params,
        messageHTML: '<html><body><span>My HTML message</span></body></html>',
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "data": undefined,
        "status": "ok",
      }
    `);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][1].content.messageHTML).toBe(
      '<html><body><span>My HTML message</span></body></html>'
    );
  });

  test('ensure error when using HTML message with no source', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      params: {
        ...executorOptions.params,
        messageHTML: '<html><body><span>My HTML message</span></body></html>',
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "errorSource": "user",
        "message": "HTML email can only be sent when the connector is configured to allow HTML",
        "status": "error",
      }
    `);
  });

  test('ensure error when using HTML message with source HTTP_REQUEST', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      source: { type: ActionExecutionSourceType.HTTP_REQUEST, source: null },
      params: {
        ...executorOptions.params,
        messageHTML: '<html><body><span>My HTML message</span></body></html>',
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "errorSource": "user",
        "message": "HTML email can only be sent when the connector is configured to allow HTML",
        "status": "error",
      }
    `);
  });

  test('ensure error when using HTML message with source SAVED_OBJECT', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      source: {
        type: ActionExecutionSourceType.SAVED_OBJECT,
        source: { type: 'alert', id: 'rule-id' },
      },
      params: {
        ...executorOptions.params,
        messageHTML: '<html><body><span>My HTML message</span></body></html>',
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "errorSource": "user",
        "message": "HTML email can only be sent when the connector is configured to allow HTML",
        "status": "error",
      }
    `);
  });

  test('ensure error when using HTML message with source BACKGROUND_TASK', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      source: {
        type: ActionExecutionSourceType.BACKGROUND_TASK,
        source: { taskId: 'task-id', taskType: 'background-task' },
      },
      params: {
        ...executorOptions.params,
        messageHTML: '<html><body><span>My HTML message</span></body></html>',
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "errorSource": "user",
        "message": "HTML email can only be sent when the connector is configured to allow HTML",
        "status": "error",
      }
    `);
  });

  test('ensure error when using HTML message with workflows notification source by default', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      source: {
        type: ActionExecutionSourceType.NOTIFICATION,
        source: { requesterId: WORKFLOWS_NOTIFICATION_REQUESTER_ID, connectorId: actionId },
      },
      params: {
        ...executorOptions.params,
        messageHTML: '<html><body><span>My HTML message</span></body></html>',
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "errorSource": "user",
        "message": "HTML email can only be sent when the connector is configured to allow HTML",
        "status": "error",
      }
    `);
  });

  test('ensure parameters are as expected with workflows notification source when connector allows HTML', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      config: {
        ...executorOptions.config,
        allowHtml: true,
      },
      source: {
        type: ActionExecutionSourceType.NOTIFICATION,
        source: { requesterId: WORKFLOWS_NOTIFICATION_REQUESTER_ID, connectorId: actionId },
      },
      params: {
        ...executorOptions.params,
        messageHTML: '<html><body><span>My HTML message</span></body></html>',
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "data": undefined,
        "status": "ok",
      }
    `);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][1].content.messageHTML).toBe(
      '<html><body><span>My HTML message</span></body></html>'
    );
  });

  test('ensure parameters are as expected with attachments with source NOTIFICATION', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithAttachments = {
      ...executorOptions,
      source: { type: ActionExecutionSourceType.NOTIFICATION, source: null },
      params: {
        ...executorOptions.params,
        attachments: [
          {
            content: 'test',
            contentType: 'test',
            encoding: 'base64',
            filename: 'test.pdf',
          },
        ],
      },
    };

    const result = await connectorType.executor(executorOptionsWithAttachments);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "data": undefined,
        "status": "ok",
      }
    `);

    delete sendEmailMock.mock.calls[0][1].configurationUtilities;
    expect(sendEmailMock.mock.calls[0][1]).toMatchInlineSnapshot(`
      Object {
        "attachments": Array [
          Object {
            "content": "test",
            "contentType": "test",
            "encoding": "base64",
            "filename": "test.pdf",
          },
        ],
        "connectorId": "some-id",
        "content": Object {
          "message": "a message to you

      ---

      This message was sent by Elastic.",
          "messageHTML": null,
          "subject": "the subject",
        },
        "hasAuth": true,
        "routing": Object {
          "bcc": Array [
            "jimmy@example.com",
          ],
          "cc": Array [
            "james@example.com",
          ],
          "from": "bob@example.com",
          "to": Array [
            "jim@example.com",
          ],
        },
        "transport": Object {
          "password": "supersecret",
          "service": "__json",
          "user": "bob",
        },
      }
    `);
  });

  test('ensure error when using attachments with no source', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      params: {
        ...executorOptions.params,
        attachments: [
          {
            content: 'test',
            contentType: 'test',
            encoding: 'base64',
            filename: 'test.pdf',
          },
        ],
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "message": "Email attachments can only be sent via notifications",
        "status": "error",
      }
    `);
  });

  test('ensure error when using attachments with source HTTP_REQUEST', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      source: { type: ActionExecutionSourceType.HTTP_REQUEST, source: null },
      params: {
        ...executorOptions.params,
        attachments: [
          {
            content: 'test',
            contentType: 'test',
            encoding: 'base64',
            filename: 'test.pdf',
          },
        ],
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "message": "Email attachments can only be sent via notifications",
        "status": "error",
      }
    `);
  });

  test('ensure error when using attachments with source SAVED_OBJECT', async () => {
    sendEmailMock.mockReset();

    const executorOptionsWithHTML = {
      ...executorOptions,
      source: {
        type: ActionExecutionSourceType.SAVED_OBJECT,
        source: { type: 'alert', id: 'rule-id' },
      },
      params: {
        ...executorOptions.params,
        attachments: [
          {
            content: 'test',
            contentType: 'test',
            encoding: 'base64',
            filename: 'test.pdf',
          },
        ],
      },
    };

    const result = await connectorType.executor(executorOptionsWithHTML);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "message": "Email attachments can only be sent via notifications",
        "status": "error",
      }
    `);
  });

  test('parameters are as expected with no auth', async () => {
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      config: {
        ...config,
        service: 'other',
        hasAuth: false,
      },
      secrets: {
        ...secrets,
        user: null,
        password: null,
      },
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);
    delete sendEmailMock.mock.calls[0][1].configurationUtilities;
    expect(sendEmailMock.mock.calls[0][1]).toMatchInlineSnapshot(`
      Object {
        "attachments": undefined,
        "connectorId": "some-id",
        "content": Object {
          "message": "a message to you

      ---

      This message was sent by Elastic.",
          "messageHTML": null,
          "subject": "the subject",
        },
        "hasAuth": false,
        "routing": Object {
          "bcc": Array [
            "jimmy@example.com",
          ],
          "cc": Array [
            "james@example.com",
          ],
          "from": "bob@example.com",
          "to": Array [
            "jim@example.com",
          ],
        },
        "transport": Object {
          "host": "a host",
          "port": 42,
          "secure": true,
        },
      }
    `);
  });

  test('parameters are as expected when using elastic_cloud service', async () => {
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      config: {
        ...config,
        service: 'elastic_cloud',
        hasAuth: false,
      },
      secrets: {
        ...secrets,
        user: null,
        password: null,
      },
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);
    delete sendEmailMock.mock.calls[0][1].configurationUtilities;
    expect(sendEmailMock.mock.calls[0][1]).toMatchInlineSnapshot(`
      Object {
        "attachments": undefined,
        "connectorId": "some-id",
        "content": Object {
          "message": "a message to you

      ---

      This message was sent by Elastic.",
          "messageHTML": null,
          "subject": "the subject",
        },
        "hasAuth": false,
        "routing": Object {
          "bcc": Array [
            "jimmy@example.com",
          ],
          "cc": Array [
            "james@example.com",
          ],
          "from": "bob@example.com",
          "to": Array [
            "jim@example.com",
          ],
        },
        "transport": Object {
          "host": "dockerhost",
          "port": 10025,
          "secure": false,
        },
      }
    `);
  });

  test('returns error when all recipient arrays are empty', async () => {
    sendEmailMock.mockReset();

    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      params: {
        ...params,
        to: [],
        cc: [],
        bcc: [],
      },
    };

    const result = await connectorType.executor(customExecutorOptions);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "errorSource": "user",
        "message": "At least one entry in [to], [cc], or [bcc] is required",
        "status": "error",
      }
    `);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  test('returns error when all recipients are empty strings', async () => {
    sendEmailMock.mockReset();

    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      params: {
        ...params,
        to: ['', ' '],
        cc: [''],
        bcc: [],
      },
    };

    const result = await connectorType.executor(customExecutorOptions);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "errorSource": "user",
        "message": "At least one entry in [to], [cc], or [bcc] is required",
        "status": "error",
      }
    `);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  test('returns expected result when an error is thrown', async () => {
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      config: {
        ...config,
        service: 'other',
        hasAuth: false,
      },
      secrets: {
        ...secrets,
        user: null,
        password: null,
      },
    };

    sendEmailMock.mockReset();
    sendEmailMock.mockRejectedValue(new Error('wops'));
    const result = await connectorType.executor(customExecutorOptions);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "message": "error sending email",
        "serviceMessage": "wops",
        "status": "error",
      }
    `);
  });

  test('returns expected result when a 450 error is thrown', async () => {
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      config: {
        ...config,
        hasAuth: false,
      },
      secrets: {
        ...secrets,
        user: null,
        password: null,
      },
    };

    const errorResponse = {
      message: 'Mail command failed: 450 4.7.1 Error: too much mail',
      response: {
        status: 450,
      },
    };

    sendEmailMock.mockReset();
    sendEmailMock.mockRejectedValue(errorResponse);
    const result = await connectorType.executor(customExecutorOptions);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "errorSource": "user",
        "message": "error sending email",
        "serviceMessage": "Mail command failed: 450 4.7.1 Error: too much mail",
        "status": "error",
      }
    `);
  });

  test('returns expected result when a 554 error is thrown', async () => {
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      config: {
        ...config,
        hasAuth: false,
      },
      secrets: {
        ...secrets,
        user: null,
        password: null,
      },
    };

    const errorResponse = {
      message: "Can't send mail - all recipients were rejected: 554 5.7.1",
      response: {
        status: 554,
      },
    };

    sendEmailMock.mockReset();
    sendEmailMock.mockRejectedValue(errorResponse);
    const result = await connectorType.executor(customExecutorOptions);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "errorSource": "user",
        "message": "error sending email",
        "serviceMessage": "Can't send mail - all recipients were rejected: 554 5.7.1",
        "status": "error",
      }
    `);
  });

  test('renders parameter templates as expected', async () => {
    expect(connectorType.renderParameterTemplates).toBeTruthy();
    const paramsWithTemplates = {
      to: [],
      cc: ['{{rogue}}'],
      bcc: ['jim', '{{rogue}}', 'bob'],
      subject: '{{rogue}}',
      message: '{{rogue}}',
      messageHTML: null,
      kibanaFooterLink: {
        path: '/',
        text: 'Go to Elastic',
      },
    };
    const variables = {
      rogue: '*bold*',
    };
    const renderedParams = connectorType.renderParameterTemplates!(
      mockedLogger,
      paramsWithTemplates,
      variables
    );

    expect(renderedParams.message).toBe('\\*bold\\*');
    expect(renderedParams).toMatchInlineSnapshot(`
      Object {
        "bcc": Array [
          "jim",
          "*bold*",
          "bob",
        ],
        "cc": Array [
          "*bold*",
        ],
        "kibanaFooterLink": Object {
          "path": "/",
          "text": "Go to Elastic",
        },
        "message": "\\\\*bold\\\\*",
        "messageHTML": null,
        "subject": "*bold*",
        "to": Array [],
      }
    `);
  });

  test('renders parameter templates with HTML as expected', async () => {
    expect(connectorType.renderParameterTemplates).toBeTruthy();
    const paramsWithTemplates = {
      to: [],
      cc: ['{{rogue}}'],
      bcc: ['jim', '{{rogue}}', 'bob'],
      subject: '{{rogue}}',
      message: '{{rogue}}',
      messageHTML: `<html><body><span>{{rogue}}</span></body></html>`,
      kibanaFooterLink: {
        path: '/',
        text: 'Go to Elastic',
      },
    };
    const variables = {
      rogue: '*bold*',
    };
    const renderedParams = connectorType.renderParameterTemplates!(
      mockedLogger,
      paramsWithTemplates,
      variables
    );
    // Yes, this is tested in the snapshot below, but it's double-escaped there,
    // so easier to see here that the escaping is correct.
    expect(renderedParams.message).toBe('\\*bold\\*');
    expect(renderedParams).toMatchInlineSnapshot(`
      Object {
        "bcc": Array [
          "jim",
          "*bold*",
          "bob",
        ],
        "cc": Array [
          "*bold*",
        ],
        "kibanaFooterLink": Object {
          "path": "/",
          "text": "Go to Elastic",
        },
        "message": "\\\\*bold\\\\*",
        "messageHTML": "<html><body><span>*bold*</span></body></html>",
        "subject": "*bold*",
        "to": Array [],
      }
    `);
  });

  test('provides no footer link when enableFooterInEmail is false', async () => {
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      configurationUtilities: {
        ...configurationUtilities,
        enableFooterInEmail: jest.fn().mockReturnValue(false),
      },
    };

    const connectorTypeWithPublicUrl = getConnectorType({
      publicBaseUrl: 'https://localhost:1234/foo/bar',
    });

    await connectorTypeWithPublicUrl.executor(customExecutorOptions);

    expect(customExecutorOptions.configurationUtilities.enableFooterInEmail).toHaveBeenCalledTimes(
      1
    );
    const sendMailCall = sendEmailMock.mock.calls[0][1];
    expect(sendMailCall.content.message).toMatchInlineSnapshot(`"a message to you"`);
  });

  test('provides a footer link to Elastic when publicBaseUrl is defined', async () => {
    const connectorTypeWithPublicUrl = getConnectorType({
      publicBaseUrl: 'https://localhost:1234/foo/bar',
    });

    await connectorTypeWithPublicUrl.executor(executorOptions);

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const sendMailCall = sendEmailMock.mock.calls[0][1];
    expect(sendMailCall.content.message).toMatchInlineSnapshot(`
      "a message to you

      ---

      This message was sent by Elastic. [Go to Elastic](https://localhost:1234/foo/bar)."
    `);
  });

  test('allows to generate a deep link into Elastic when publicBaseUrl is defined', async () => {
    const connectorTypeWithPublicUrl = getConnectorType({
      publicBaseUrl: 'https://localhost:1234/foo/bar',
    });

    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      params: {
        ...params,
        kibanaFooterLink: {
          path: '/my/app',
          text: 'View this in Elastic',
        },
      },
    };

    await connectorTypeWithPublicUrl.executor(customExecutorOptions);

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const sendMailCall = sendEmailMock.mock.calls[0][1];
    expect(sendMailCall.content.message).toMatchInlineSnapshot(`
      "a message to you

      ---

      This message was sent by Elastic. [View this in Elastic](https://localhost:1234/foo/bar/my/app)."
    `);
  });

  test('ensure execution runs validator with allowMustache false', async () => {
    const configUtils = actionsConfigMock.create();
    configUtils.validateEmailAddresses.mockImplementation(validateEmailAddressesImpl);

    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      params: {
        ...params,
      },
      configurationUtilities: configUtils,
    };

    const result = await connectorType.executor(customExecutorOptions);
    expect(result).toMatchInlineSnapshot(`
      Object {
        "actionId": "some-id",
        "message": "[to/cc/bcc]: stub for actual message",
        "status": "error",
      }
    `);
    expect(configUtils.validateEmailAddresses.mock.calls).toMatchInlineSnapshot(`
      Array [
        Array [
          Array [
            "jim@example.com",
            "james@example.com",
            "jimmy@example.com",
          ],
        ],
      ]
    `);
  });

  test('parameters are as expected when using ses service without ses kbn config', async () => {
    const mockedActionsConfig = actionsConfigMock.create();
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      configurationUtilities: mockedActionsConfig,
      config: {
        ...config,
        service: 'ses',
        host: null,
        port: null,
        hasAuth: false,
      },
      secrets: {
        ...secrets,
        user: null,
        password: null,
      },
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);
    expect(sendEmailMock.mock.calls[0][1].transport).toStrictEqual({
      service: 'ses',
    });
  });

  test('parameters are as expected when using ses service with a custom host', async () => {
    const mockedActionsConfig = actionsConfigMock.create();
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      configurationUtilities: mockedActionsConfig,
      config: {
        ...config,
        service: 'ses',
        host: 'email-smtp.eu-west-1.amazonaws.com',
        port: 465,
        secure: true,
        hasAuth: false,
      },
      secrets: {
        ...secrets,
        user: null,
        password: null,
      },
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);
    expect(sendEmailMock.mock.calls[0][1].transport).toStrictEqual({
      host: 'email-smtp.eu-west-1.amazonaws.com',
      port: 465,
      secure: true,
    });
  });

  test('parameters are as expected when using ses service with a FIPS host', async () => {
    const mockedActionsConfig = actionsConfigMock.create();
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      configurationUtilities: mockedActionsConfig,
      config: {
        ...config,
        service: 'ses',
        host: 'email-smtp-fips.us-east-1.amazonaws.com',
        port: 465,
        secure: true,
        hasAuth: false,
      },
      secrets: {
        ...secrets,
        user: null,
        password: null,
      },
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);
    expect(sendEmailMock.mock.calls[0][1].transport).toStrictEqual({
      host: 'email-smtp-fips.us-east-1.amazonaws.com',
      port: 465,
      secure: true,
    });
  });

  test('parameters are as expected when using ses service with a legacy non-SES host', async () => {
    const mockedActionsConfig = actionsConfigMock.create();
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      configurationUtilities: mockedActionsConfig,
      config: {
        ...config,
        service: 'ses',
        host: 'smtp.example.com',
        port: 465,
        secure: true,
        hasAuth: false,
      },
      secrets: {
        ...secrets,
        user: null,
        password: null,
      },
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);
    expect(sendEmailMock.mock.calls[0][1].transport).toStrictEqual({
      service: 'ses',
    });
  });

  test('parameters are as expected when using ses service and ses kbn config', async () => {
    const mockedActionsConfig = actionsConfigMock.create();
    mockedActionsConfig.getAwsSesConfig = jest.fn().mockReturnValue({
      host: 'aws-ses-host',
      port: 5555,
      secure: true,
    });
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      configurationUtilities: mockedActionsConfig,
      config: {
        ...config,
        service: 'ses',
        hasAuth: false,
      },
      secrets: {
        ...secrets,
        user: null,
        password: null,
      },
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);
    expect(sendEmailMock.mock.calls[0][1].transport).toStrictEqual({
      host: 'aws-ses-host',
      port: 5555,
      secure: true,
    });
  });

  const LongString = ''.padEnd(1000, 'x');
  const MaxEmailBodyLength = 100;

  test('message parameter is trimmed to the maximum allowed length', async () => {
    const mockedActionsConfig = actionsConfigMock.create();
    mockedActionsConfig.getMaxEmailBodyLength = jest.fn().mockReturnValue(MaxEmailBodyLength);
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      params: {
        ...executorOptions.params,
        message: LongString,
      },
      configurationUtilities: mockedActionsConfig,
      config: {
        ...config,
        allowHtml: true,
      },
      secrets,
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);

    const additionalTextWeAdded = 273; // determined manually looking at the output
    expect(sendEmailMock.mock.calls[0][1].content.message.length).toBe(
      MaxEmailBodyLength + additionalTextWeAdded
    );

    const expectedMessage = `connector "some-id" email parameter message length 1000 exceeds xpack.actions.email.maximum_body_length bytes (100) and has been trimmed`;
    expect(mockedLogger.warn).toHaveBeenCalledWith(expectedMessage);
  });

  test('message parameter is trimmed to 0 length if configured', async () => {
    const mockedActionsConfig = actionsConfigMock.create();
    mockedActionsConfig.getMaxEmailBodyLength = jest.fn().mockReturnValue(0);
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      params: {
        ...executorOptions.params,
        message: LongString,
      },
      configurationUtilities: mockedActionsConfig,
      config: {
        ...config,
        allowHtml: true,
      },
      secrets,
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);

    const additionalTextWeAdded = 271; // determined manually looking at the output
    expect(sendEmailMock.mock.calls[0][1].content.message.length).toBe(additionalTextWeAdded);

    const expectedMessage = `connector "some-id" email parameter message length 1000 exceeds xpack.actions.email.maximum_body_length bytes (0) and has been trimmed`;
    expect(mockedLogger.warn).toHaveBeenCalledWith(expectedMessage);
  });

  test('messageHTML parameter is trimmed to the maximum allowed length', async () => {
    const mockedActionsConfig = actionsConfigMock.create();
    mockedActionsConfig.getMaxEmailBodyLength = jest.fn().mockReturnValue(MaxEmailBodyLength);
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      source: { type: ActionExecutionSourceType.NOTIFICATION, source: null },
      params: {
        ...executorOptions.params,
        message: 'hallo',
        messageHTML: LongString,
      },
      configurationUtilities: mockedActionsConfig,
      config,
      secrets,
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);

    const additionalTextWeAdded = 233; // determined manually looking at the output
    expect(sendEmailMock.mock.calls[0][1].content.messageHTML.length).toBe(
      MaxEmailBodyLength + additionalTextWeAdded
    );

    const expectedMessage = `connector "some-id" email parameter messageHTML length 1000 exceeds xpack.actions.email.maximum_body_length bytes (100) and has been trimmed`;
    expect(mockedLogger.warn).toHaveBeenCalledWith(expectedMessage);
  });

  test('messageHTML parameter is trimmed to 0 length if configured', async () => {
    const mockedActionsConfig = actionsConfigMock.create();
    mockedActionsConfig.getMaxEmailBodyLength = jest.fn().mockReturnValue(0);
    const customExecutorOptions: EmailConnectorTypeExecutorOptions = {
      ...executorOptions,
      source: { type: ActionExecutionSourceType.NOTIFICATION, source: null },
      params: {
        ...executorOptions.params,
        message: 'hallo',
        messageHTML: LongString,
      },
      configurationUtilities: mockedActionsConfig,
      config,
      secrets,
    };

    sendEmailMock.mockReset();
    await connectorType.executor(customExecutorOptions);

    const additionalTextWeAdded = 231; // determined manually looking at the output
    expect(sendEmailMock.mock.calls[0][1].content.messageHTML.length).toBe(additionalTextWeAdded);

    const expectedMessage = `connector "some-id" email parameter messageHTML length 1000 exceeds xpack.actions.email.maximum_body_length bytes (0) and has been trimmed`;
    expect(mockedLogger.warn).toHaveBeenCalledWith(expectedMessage);
  });

  test('includes replyTo in routing when provided', async () => {
    sendEmailMock.mockReset();

    await connectorType.executor({
      ...executorOptions,
      params: {
        ...executorOptions.params,
        replyTo: ['reply@example.com'],
      },
    });

    const routing = sendEmailMock.mock.calls[0][1].routing;
    expect(routing.replyTo).toEqual(['reply@example.com']);
  });

  test('does not include replyTo in routing when not provided', async () => {
    sendEmailMock.mockReset();

    await connectorType.executor(executorOptions);

    const routing = sendEmailMock.mock.calls[0][1].routing;
    expect(routing).not.toHaveProperty('replyTo');
  });
});

describe('execute() Elastic Cloud trial subject prefix', () => {
  const secrets: ConnectorTypeSecretsType = {
    user: 'bob',
    password: 'supersecret',
    clientSecret: null,
  };
  const params: ActionParamsType = {
    to: ['jim@example.com'],
    cc: [],
    bcc: [],
    subject: 'the subject',
    message: 'a message to you',
    messageHTML: null,
    kibanaFooterLink: {
      path: '/',
      text: 'Go to Elastic',
    },
  };
  const connectorUsageCollector = new ConnectorUsageCollector({
    logger: mockedLogger,
    connectorId: 'test-connector-id',
  });

  const buildExecutorOptions = (
    config: ConnectorTypeConfigType
  ): EmailConnectorTypeExecutorOptions => ({
    actionId: 'some-id',
    config,
    params,
    secrets,
    services,
    configurationUtilities: actionsConfigMock.create(),
    logger: mockedLogger,
    connectorUsageCollector,
  });

  const elasticCloudConfig: ConnectorTypeConfigType = {
    service: AdditionalEmailServices.ELASTIC_CLOUD,
    host: null,
    port: null,
    secure: null,
    from: 'bob@example.com',
    hasAuth: true,
    clientId: null,
    tenantId: null,
    oauthTokenUrl: null,
  };

  beforeEach(() => {
    sendEmailMock.mockReset();
  });

  test('prefixes the subject when the deployment is a trial and service is elastic_cloud', async () => {
    const trialConnectorType = getConnectorType({
      isElasticCloudTrial: () => Promise.resolve(true),
    });

    await trialConnectorType.executor(buildExecutorOptions(elasticCloudConfig));

    expect(sendEmailMock.mock.calls[0][1].content.subject).toBe(
      `${ELASTIC_CLOUD_TRIAL_SUBJECT_PREFIX} the subject`
    );
  });

  test('does not prefix the subject when the deployment is not a trial', async () => {
    const nonTrialConnectorType = getConnectorType({
      isElasticCloudTrial: () => Promise.resolve(false),
    });

    await nonTrialConnectorType.executor(buildExecutorOptions(elasticCloudConfig));

    expect(sendEmailMock.mock.calls[0][1].content.subject).toBe('the subject');
  });

  test('does not prefix the subject for non elastic_cloud services even on a trial', async () => {
    const trialConnectorType = getConnectorType({
      isElasticCloudTrial: () => Promise.resolve(true),
    });

    await trialConnectorType.executor(
      buildExecutorOptions({ ...elasticCloudConfig, service: '__json' })
    );

    expect(sendEmailMock.mock.calls[0][1].content.subject).toBe('the subject');
  });

  test('does not prefix the subject when trial detection is unavailable (self-managed)', async () => {
    const selfManagedConnectorType = getConnectorType({});

    await selfManagedConnectorType.executor(buildExecutorOptions(elasticCloudConfig));

    expect(sendEmailMock.mock.calls[0][1].content.subject).toBe('the subject');
  });

  test('does not add a duplicate prefix when the subject already carries it', async () => {
    const trialConnectorType = getConnectorType({
      isElasticCloudTrial: () => Promise.resolve(true),
    });

    await trialConnectorType.executor({
      ...buildExecutorOptions(elasticCloudConfig),
      params: { ...params, subject: `${ELASTIC_CLOUD_TRIAL_SUBJECT_PREFIX} the subject` },
    });

    expect(sendEmailMock.mock.calls[0][1].content.subject).toBe(
      `${ELASTIC_CLOUD_TRIAL_SUBJECT_PREFIX} the subject`
    );
  });
});

describe('validateConfig AWS SES specific checks', () => {
  const awsSesHost = 'email-smtp.us-east-1.amazonaws.com';
  const awsSesPort = 465;

  const getSesConfig = (overrides?: {}) => ({
    ...getConfig({
      service: AdditionalEmailServices.AWS_SES,
      host: awsSesHost,
      port: awsSesPort,
      secure: true,
    }),
    ...overrides,
  });

  let configUtilsWithSes: jest.Mocked<ActionsConfigurationUtilities>;

  beforeEach(() => {
    configUtilsWithSes = {
      ...actionsConfigMock.create(),
      getAwsSesConfig: jest.fn(() => getSesConfig()),
    } as unknown as jest.Mocked<ActionsConfigurationUtilities>;
  });

  test('throws if both host and port do not match AWS SES config', () => {
    const config = getSesConfig({ host: 'wrong-host', port: 123 });
    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities: configUtilsWithSes });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [ses.host]/[ses.port] does not match with the configured AWS SES host/port combination"`
    );
  });

  test('throws if host does not match AWS SES config', () => {
    const config = getSesConfig({ host: 'wrong-host' });
    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities: configUtilsWithSes });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [ses.host] does not match with the configured AWS SES host"`
    );
  });

  test('throws if port does not match AWS SES config', () => {
    const config = getSesConfig({ port: 123 });
    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities: configUtilsWithSes });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [ses.port] does not match with the configured AWS SES port"`
    );
  });

  test('throws if secure is not true for AWS SES', () => {
    const config = getSesConfig({ secure: false });
    expect(() => {
      validateConfig(connectorType, config, { configurationUtilities: configUtilsWithSes });
    }).toThrowErrorMatchingInlineSnapshot(
      `"error validating connector type config: [ses.secure] must be true for AWS SES"`
    );
  });
});

function validateEmailAddressesImpl(
  addresses: string[],
  options?: ValidateEmailAddressesOptions
): string | undefined {
  return 'stub for actual message';
}

function getActionsConfigUtils(config: Partial<ActionsConfig>): ActionsConfigurationUtilities {
  const validatedConfig = actionsConfigSchema.validate(config);
  return getActionsConfigurationUtilities(validatedConfig);
}
