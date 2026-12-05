/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy, useEffect, useMemo, useRef, useState } from 'react';
import { isEmpty } from 'lodash';
import { EuiFlexItem, EuiFlexGroup, EuiTitle, EuiSpacer } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { EuiLink } from '@elastic/eui';
import { InvalidEmailReason } from '@kbn/actions-plugin/common';
import { fieldValidators } from '@kbn/es-ui-shared-plugin/static/forms/helpers';
import type { ActionsPublicPluginSetup } from '@kbn/actions-plugin/public';
import type { FieldConfig } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import {
  UseField,
  useFormContext,
  useFormData,
} from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import {
  NumericField,
  SelectField,
  TextField,
  ToggleField,
  PasswordField,
} from '@kbn/es-ui-shared-plugin/static/forms/components';
import type { ActionConnectorFieldsProps } from '@kbn/triggers-actions-ui-plugin/public';
import { useConnectorContext, useKibana } from '@kbn/triggers-actions-ui-plugin/public';
import { AdditionalEmailServices } from '../../../common';
import { emailServices, getEmailServices } from './email';
import { useEmailConfig } from './use_email_config';
import * as i18n from './translations';

const { emptyField } = fieldValidators;

const ExchangeFormFields = lazy(() => import('./exchange_form'));

const shouldDisableEmailConfiguration = (service: string | null | undefined) =>
  isEmpty(service) ||
  (service !== AdditionalEmailServices.EXCHANGE &&
    service !== AdditionalEmailServices.OTHER &&
    service !== AdditionalEmailServices.AWS_SES);

const getEmailConfig = (
  href: string,
  validateFunc: ActionsPublicPluginSetup['validateEmailAddresses']
): FieldConfig<string> => ({
  label: i18n.FROM_LABEL,
  helpText: (
    <EuiLink href={href} target="_blank">
      <FormattedMessage
        id="xpack.stackConnectors.components.email.configureAccountsHelpLabel"
        defaultMessage="Configure email accounts"
      />
    </EuiLink>
  ),
  validations: [
    { validator: emptyField(i18n.SENDER_REQUIRED) },
    {
      validator: ({ value }) => {
        const validatedEmail = validateFunc([value], { isSender: true })[0];
        if (!validatedEmail.valid) {
          const message =
            validatedEmail.reason === InvalidEmailReason.notAllowed
              ? i18n.getNotAllowedEmailAddress(value)
              : i18n.getInvalidEmailAddress(value);

          return {
            message,
          };
        }
      },
    },
  ],
});

const portConfig: FieldConfig<string> = {
  label: i18n.PORT_LABEL,
  validations: [
    {
      validator: emptyField(i18n.PORT_REQUIRED),
    },
    {
      validator: ({ value }) => {
        const port = Number.parseFloat(value);

        if (!Number.isInteger(port)) {
          return { message: i18n.PORT_INVALID };
        }
      },
    },
  ],
};

export const EmailActionConnectorFields: React.FunctionComponent<ActionConnectorFieldsProps> = ({
  readOnly,
}) => {
  const {
    docLinks,
    http,
    isCloud,
    notifications: { toasts },
  } = useKibana().services;
  const {
    services: { validateEmailAddresses, enabledEmailServices },
  } = useConnectorContext();

  const form = useFormContext();
  const { updateFieldValues } = form;
  const [{ config }] = useFormData({
    watch: ['config.service', 'config.hasAuth', 'config.allowHtml'],
  });

  const emailFieldConfig = useMemo(
    () => getEmailConfig(docLinks.links.alerting.emailActionConfig, validateEmailAddresses),
    [docLinks.links.alerting.emailActionConfig, validateEmailAddresses]
  );

  const { service = null, hasAuth = false, allowHtml = false } = config ?? {};

  const disableServiceConfig = shouldDisableEmailConfiguration(service);
  const showAllowHtmlConfig =
    !isEmpty(service) && service !== AdditionalEmailServices.ELASTIC_CLOUD;
  const { isLoading, getEmailServiceConfig } = useEmailConfig({ http, toasts });
  const initialService = useRef(service);
  const initialHost = useRef(config?.host);
  const previousService = useRef(service);
  const [isSesOverridden, setIsSesOverridden] = useState(false);

  if (!initialService.current && service) {
    initialService.current = service;
  }

  if (initialHost.current === undefined && config?.host) {
    initialHost.current = config.host;
  }

  if (!previousService.current && service) {
    previousService.current = service;
  }

  const availableEmailServices = getEmailServices(
    isCloud,
    enabledEmailServices,
    initialService.current
  );

  useEffect(() => {
    async function fetchConfig() {
      const serviceChanged = service !== previousService.current;
      previousService.current = service;

      if (
        service === null ||
        service === AdditionalEmailServices.OTHER ||
        service === AdditionalEmailServices.EXCHANGE
      ) {
        setIsSesOverridden(false);
        return;
      }

      const emailConfig = await getEmailServiceConfig(service);
      const sesOverridden =
        service === AdditionalEmailServices.AWS_SES &&
        emailConfig?.isAwsSesOverride === true;
      setIsSesOverridden(sesOverridden);

      if (
        !serviceChanged &&
        service === AdditionalEmailServices.AWS_SES &&
        !sesOverridden &&
        initialHost.current &&
        initialHost.current !== emailConfig?.host
      ) {
        return;
      }

      updateFieldValues({
        config: {
          host: emailConfig?.host,
          port: emailConfig?.port,
          secure: emailConfig?.secure,
        },
      });
    }

    fetchConfig();
  }, [updateFieldValues, getEmailServiceConfig, service]);

  useEffect(() => {
    if (service === AdditionalEmailServices.ELASTIC_CLOUD && allowHtml) {
      updateFieldValues({
        config: {
          allowHtml: false,
        },
      });
    }
  }, [allowHtml, service, updateFieldValues]);

  return (
    <>
      <EuiFlexGroup>
        <EuiFlexItem>
          <UseField
            path="config.from"
            component={TextField}
            config={emailFieldConfig}
            componentProps={{
              euiFieldProps: { 'data-test-subj': 'emailFromInput', readOnly },
            }}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      <EuiFlexGroup justifyContent="spaceBetween">
        <EuiFlexItem>
          <UseField
            path="config.service"
            component={SelectField}
            config={{
              defaultValue: getDefaultService({ service, enabledEmailServices }),
              label: i18n.SERVICE_LABEL,
              validations: [
                {
                  validator: emptyField(i18n.SERVICE_REQUIRED),
                },
              ],
            }}
            componentProps={{
              euiFieldProps: {
                'data-test-subj': 'emailServiceSelectInput',
                options: availableEmailServices,
                fullWidth: true,
                hasNoInitialSelection: true,
                disabled: readOnly || isLoading,
                isLoading,
                readOnly,
              },
            }}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {showAllowHtmlConfig && (
        <EuiFlexGroup>
          <EuiFlexItem>
            <EuiSpacer size="m" />
            <UseField
              path="config.allowHtml"
              component={ToggleField}
              config={{
                defaultValue: false,
                helpText: i18n.ALLOW_HTML_HELP,
              }}
              componentProps={{
                euiFieldProps: {
                  'data-test-subj': 'emailAllowHtmlSwitch',
                  label: i18n.ALLOW_HTML_LABEL,
                  disabled: readOnly,
                  readOnly,
                },
              }}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
      {service === AdditionalEmailServices.EXCHANGE && <ExchangeFormFields readOnly={readOnly} />}

      {!isEmpty(service) && service !== AdditionalEmailServices.EXCHANGE && (
        <>
          <EuiSpacer size="m" />
          <EuiFlexGroup justifyContent="spaceBetween">
            <EuiFlexItem>
              <UseField
                path="config.host"
                component={TextField}
                config={{
                  label: i18n.HOST_LABEL,
                  helpText: isSesOverridden ? i18n.SES_OVERRIDE_HELP : undefined,
                  validations: [
                    {
                      validator: emptyField(i18n.HOST_REQUIRED),
                    },
                  ],
                }}
                componentProps={{
                  euiFieldProps: {
                    'data-test-subj': 'emailHostInput',
                    readOnly,
                    isLoading,
                    disabled: disableServiceConfig || isSesOverridden || isLoading,
                  },
                }}
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiFlexGroup justifyContent="spaceBetween">
                <EuiFlexItem>
                  <UseField
                    path="config.port"
                    component={NumericField}
                    config={portConfig}
                    componentProps={{
                      euiFieldProps: {
                        'data-test-subj': 'emailPortInput',
                        readOnly,
                        isLoading,
                        disabled: disableServiceConfig || isSesOverridden || isLoading,
                      },
                    }}
                  />
                </EuiFlexItem>
                <EuiFlexItem>
                  <UseField
                    path="config.secure"
                    component={ToggleField}
                    config={{ defaultValue: false }}
                    componentProps={{
                      hasEmptyLabelSpace: true,
                      euiFieldProps: {
                        label: i18n.SECURE_LABEL,
                        disabled: readOnly || disableServiceConfig || isSesOverridden || isLoading,
                        'data-test-subj': 'emailSecureSwitch',
                        readOnly,
                      },
                    }}
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiFlexGroup>
            <EuiFlexItem>
              <EuiSpacer size="m" />
              <EuiTitle size="xxs">
                <h4>
                  <FormattedMessage
                    id="xpack.stackConnectors.components.email.authenticationLabel"
                    defaultMessage="Authentication"
                  />
                </h4>
              </EuiTitle>
              <EuiSpacer size="s" />
              <UseField
                path="config.hasAuth"
                component={ToggleField}
                config={{ defaultValue: true }}
                componentProps={{
                  euiFieldProps: {
                    'data-test-subj': 'emailHasAuthSwitch',
                    label: i18n.HAS_AUTH_LABEL,
                    disabled: readOnly,
                    readOnly,
                  },
                }}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
          {hasAuth ? (
            <>
              <EuiSpacer size="m" />
              <EuiFlexGroup justifyContent="spaceBetween">
                <EuiFlexItem>
                  <UseField
                    path="secrets.user"
                    component={TextField}
                    config={{
                      label: i18n.USERNAME_LABEL,
                      validations: [
                        {
                          validator: emptyField(i18n.USERNAME_REQUIRED),
                        },
                      ],
                    }}
                    componentProps={{
                      euiFieldProps: { 'data-test-subj': 'emailUserInput', readOnly },
                    }}
                  />
                </EuiFlexItem>
                <EuiFlexItem>
                  <UseField
                    path="secrets.password"
                    config={{
                      label: i18n.PASSWORD_LABEL,
                      validations: [
                        {
                          validator: emptyField(i18n.PASSWORD_REQUIRED),
                        },
                      ],
                    }}
                    component={PasswordField}
                    componentProps={{
                      euiFieldProps: { readOnly, 'data-test-subj': 'emailPasswordInput' },
                    }}
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
            </>
          ) : null}
        </>
      )}
    </>
  );
};

// if the string == null or is empty, return null, else return string
export function nullableString(str: string | null | undefined) {
  if (str == null || str.trim() === '') return null;
  return str;
}

// eslint-disable-next-line import/no-default-export
export { EmailActionConnectorFields as default };

const getDefaultService = ({
  service,
  enabledEmailServices,
}: {
  service?: string | null;
  enabledEmailServices?: string[];
}): string => {
  if (service || !enabledEmailServices) {
    return service ?? '';
  }

  const hasAll = enabledEmailServices.some((emailService) => emailService === '*');
  const firstAvailableService = enabledEmailServices[0];

  const foundService = emailServices.find(
    (emailService) => emailService['kbn-setting-value'] === firstAvailableService
  );

  const defaultService = hasAll
    ? AdditionalEmailServices.OTHER
    : ((foundService?.value as string) ?? '');

  return defaultService;
};
