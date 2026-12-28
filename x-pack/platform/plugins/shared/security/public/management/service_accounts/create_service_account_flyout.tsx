/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiColorPicker,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiIconTip,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useEffect, useRef, useState } from 'react';
import useAsyncRetry from 'react-use/lib/useAsyncRetry';
import useMountedState from 'react-use/lib/useMountedState';

import { type IHttpFetchError, isHttpFetchError } from '@kbn/core-http-browser';
import type { ServiceAccount } from '@kbn/core-security-browser';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import {
  getUserAvatarColor,
  isValidUserProfileAvatarInitials,
  USER_AVATAR_MAX_INITIALS_CODE_UNITS,
} from '@kbn/user-profile-components';
import type { PublicMethodsOf } from '@kbn/utility-types';

import { getServiceAccountAvatarInitials, ServiceAccountAvatar } from './service_account_avatar';
import { ServiceAccountRoleSelector } from './service_account_role_selector';
import {
  ES_SERVICE_ACCOUNT_MAX_ROLES,
  SERVICE_ACCOUNT_COLOR_REGEX,
  SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH,
  SERVICE_ACCOUNT_NAME_MAX_LENGTH,
  SERVICE_ACCOUNT_NAME_REGEX,
  UIAM_SERVICE_ACCOUNT_MAX_ROLES,
} from '../../../common/service_accounts/constants';
import { getRandomColor } from '../../account_management/user_profile/utils';
import type { ServiceAccountsAPIClient } from '../../service_accounts';
import type { RolesAPIClient } from '../roles';

interface Props {
  isServerless: boolean;
  serviceAccountsAPIClient: Pick<PublicMethodsOf<ServiceAccountsAPIClient>, 'create'>;
  rolesAPIClient: Pick<PublicMethodsOf<RolesAPIClient>, 'getRoles'>;
  createRoleUrl?: string;
  onClose: () => void;
  onCreated: (account: ServiceAccount) => void;
  onError: (error: Error, title: string) => void;
}

const isFormError = (error: unknown): error is IHttpFetchError =>
  isHttpFetchError(error) && (error.response?.status === 400 || error.response?.status === 409);

export const CreateServiceAccountFlyout = ({
  isServerless,
  serviceAccountsAPIClient,
  rolesAPIClient,
  createRoleUrl,
  onClose,
  onCreated,
  onError,
}: Props) => {
  const { euiTheme } = useEuiTheme();
  const [nameTouched, setNameTouched] = useState(false);
  const titleId = useGeneratedHtmlId({ prefix: 'createServiceAccountTitle' });
  const formId = useGeneratedHtmlId({ prefix: 'createServiceAccountForm' });
  const nameId = useGeneratedHtmlId({ prefix: 'createServiceAccountName' });
  const initialsId = useGeneratedHtmlId({ prefix: 'createServiceAccountInitials' });
  const colorId = useGeneratedHtmlId({ prefix: 'createServiceAccountColor' });
  const rolesId = useGeneratedHtmlId({ prefix: 'createServiceAccountRoles' });
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  // `undefined` means the field follows the name, until the person edits it. An edit, including
  // clearing the field, is kept as typed, as the user profile form does. Both fields are required,
  // so a cleared field is an error and is never sent as blank.
  const [initialsOverride, setInitialsOverride] = useState<string>();
  const [initialsTouched, setInitialsTouched] = useState(false);
  const [colorOverride, setColorOverride] = useState<string>();
  const [colorTouched, setColorTouched] = useState(false);
  const [roles, setRoles] = useState<string[]>([]);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const saving = useRef(false);
  const isMounted = useMountedState();
  const availableRoles = useAsyncRetry(
    () => rolesAPIClient.getRoles({ includeReservedRoles: true }),
    [rolesAPIClient]
  );
  const { retry: refreshRoles } = availableRoles;
  useEffect(() => {
    const refresh = () => refreshRoles();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refreshRoles]);
  const unavailableRoleNames = roles.filter(
    (roleName) => !availableRoles.value?.some((role) => role.name === roleName)
  );
  const maxRoles = isServerless ? UIAM_SERVICE_ACCOUNT_MAX_ROLES : ES_SERVICE_ACCOUNT_MAX_ROLES;
  const hasTooManyRoles = roles.length > maxRoles;
  const isRolesInvalid = roles.length === 0 || hasTooManyRoles || unavailableRoleNames.length > 0;
  const rolesError =
    unavailableRoleNames.length > 0
      ? i18n.translate(
          'xpack.security.management.serviceAccounts.create.unavailableRolesErrorMessage',
          {
            defaultMessage: 'Remove roles that are no longer available: {roles}.',
            values: { roles: i18n.formatList('conjunction', unavailableRoleNames) },
          }
        )
      : hasTooManyRoles
        ? i18n.translate(
            'xpack.security.management.serviceAccounts.create.tooManyRolesErrorMessage',
            {
              defaultMessage: 'Select no more than {maxRoles} roles.',
              values: { maxRoles },
            }
          )
        : i18n.translate('xpack.security.management.serviceAccounts.create.rolesErrorMessage', {
            defaultMessage: 'Select at least one role.',
          });
  const normalizedName = name.trim();
  const isNameInvalid =
    !SERVICE_ACCOUNT_NAME_REGEX.test(normalizedName) ||
    normalizedName.length > SERVICE_ACCOUNT_NAME_MAX_LENGTH;
  const derivedInitials = normalizedName ? getServiceAccountAvatarInitials(normalizedName) : '';
  const derivedColor = normalizedName ? getUserAvatarColor({ username: normalizedName }) : '';
  const initials = initialsOverride ?? derivedInitials;
  const color = colorOverride ?? derivedColor;
  const normalizedInitials = initials.trim();
  const isInitialsMissing = normalizedInitials === '';
  const isInitialsTooLong = !isValidUserProfileAvatarInitials(normalizedInitials);
  const isInitialsInvalid = isInitialsMissing || isInitialsTooLong;
  const isColorMissing = color === '';
  const isColorMalformed = !isColorMissing && !SERVICE_ACCOUNT_COLOR_REGEX.test(color);
  const isColorInvalid = isColorMissing || isColorMalformed;
  // Both fields are empty until a name is typed, and the name error already blocks submit, so an
  // empty field only reports itself once there is a name.
  const initialsError = isInitialsTooLong
    ? i18n.translate('xpack.security.management.serviceAccounts.create.initialsErrorMessage', {
        defaultMessage: 'Enter no more than 2 characters.',
      })
    : isInitialsMissing && normalizedName
      ? i18n.translate('xpack.security.management.serviceAccounts.create.initialsRequiredError', {
          defaultMessage: 'Add initials',
        })
      : undefined;
  const colorError = isColorMalformed
    ? i18n.translate('xpack.security.management.serviceAccounts.create.colorErrorMessage', {
        defaultMessage: 'Enter a valid HEX color code.',
      })
    : isColorMissing && normalizedName
      ? i18n.translate('xpack.security.management.serviceAccounts.create.colorRequiredError', {
          defaultMessage: 'Select a color.',
        })
      : undefined;
  const showInitialsError = (hasSubmitted || initialsTouched) && initialsError !== undefined;
  const showColorError = (hasSubmitted || colorTouched) && colorError !== undefined;

  const submit = async () => {
    if (saving.current) return;
    setHasSubmitted(true);
    if (
      isNameInvalid ||
      isInitialsInvalid ||
      isColorInvalid ||
      isRolesInvalid ||
      availableRoles.loading ||
      availableRoles.error
    ) {
      return;
    }
    saving.current = true;
    setIsSaving(true);
    setSaveError(undefined);
    let account: ServiceAccount;
    try {
      account = await serviceAccountsAPIClient.create({
        name: normalizedName,
        roles,
        ...(description.trim() ? { description: description.trim() } : {}),
        initials: normalizedInitials,
        color,
      });
    } catch (error) {
      if (!isMounted()) return;
      if (!isFormError(error)) {
        onError(
          error,
          i18n.translate('xpack.security.management.serviceAccounts.create.createErrorTitle', {
            defaultMessage: 'Unable to create "{name}"',
            values: { name: normalizedName },
          })
        );
        return;
      }
      const message =
        error.body &&
        typeof error.body === 'object' &&
        'message' in error.body &&
        typeof error.body.message === 'string'
          ? error.body.message
          : i18n.translate('xpack.security.management.serviceAccounts.create.failedErrorMessage', {
              defaultMessage: 'Unable to create the service account. Try again.',
            });
      setSaveError(message);
      return;
    } finally {
      saving.current = false;
      if (isMounted()) setIsSaving(false);
    }
    if (isMounted()) onCreated(account);
  };

  return (
    <EuiFlyout
      size={540}
      maxWidth="100vw"
      aria-labelledby={titleId}
      onClose={() => {
        if (!saving.current) onClose();
      }}
      closeButtonProps={{ isDisabled: isSaving }}
      data-test-subj="createServiceAccountFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>
            <FormattedMessage
              id="xpack.security.management.serviceAccounts.create.flyoutTitle"
              defaultMessage="Create account"
            />
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiForm
          id={formId}
          component="form"
          aria-labelledby={titleId}
          fullWidth
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          isInvalid={Boolean(saveError)}
          error={saveError}
        >
          <EuiFormRow
            id={nameId}
            fullWidth
            label={i18n.translate('xpack.security.management.serviceAccounts.create.nameLabel', {
              defaultMessage: 'Name',
            })}
            isInvalid={(hasSubmitted || nameTouched) && isNameInvalid}
            error={i18n.translate(
              'xpack.security.management.serviceAccounts.create.nameErrorMessage',
              {
                defaultMessage:
                  'Enter a name of up to {maxLength} characters, starting with a letter or digit and containing only letters, digits, hyphens, or underscores.',
                values: { maxLength: SERVICE_ACCOUNT_NAME_MAX_LENGTH },
              }
            )}
          >
            <EuiFieldText
              onBlur={() => setNameTouched(true)}
              fullWidth
              value={name}
              maxLength={SERVICE_ACCOUNT_NAME_MAX_LENGTH}
              onChange={(event) => setName(event.target.value)}
              isInvalid={(hasSubmitted || nameTouched) && isNameInvalid}
              disabled={isSaving}
              data-test-subj="serviceAccountNameInput"
            />
          </EuiFormRow>
          <EuiFormRow
            fullWidth
            label={i18n.translate(
              'xpack.security.management.serviceAccounts.create.descriptionLabel',
              { defaultMessage: 'Description (optional)' }
            )}
          >
            <EuiFieldText
              fullWidth
              data-test-subj="createServiceAccountDescription"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={SERVICE_ACCOUNT_DESCRIPTION_MAX_LENGTH}
              disabled={isSaving}
            />
          </EuiFormRow>
          {/* Not a form row, so it brings no gap of its own: give it the one form rows have. */}
          <EuiFlexGroup
            responsive={false}
            gutterSize="m"
            alignItems="flexStart"
            css={{ marginBlock: euiTheme.size.base }}
            data-test-subj="serviceAccountAvatarFields"
          >
            <EuiFlexItem grow={false}>
              <EuiFormRow hasEmptyLabelSpace data-test-subj="serviceAccountAvatarPreview">
                <ServiceAccountAvatar
                  size="m"
                  account={{
                    name: normalizedName,
                    // An entry that cannot be saved previews the default, as does an empty one.
                    initials: isInitialsInvalid ? undefined : normalizedInitials,
                    color: isColorInvalid ? undefined : color,
                  }}
                />
              </EuiFormRow>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFormRow
                id={initialsId}
                label={i18n.translate(
                  'xpack.security.management.serviceAccounts.create.initialsLabel',
                  { defaultMessage: 'Initials' }
                )}
                isInvalid={showInitialsError}
                error={initialsError}
              >
                <EuiFieldText
                  value={initials}
                  maxLength={USER_AVATAR_MAX_INITIALS_CODE_UNITS}
                  onChange={(event) => setInitialsOverride(event.target.value)}
                  onBlur={() => setInitialsTouched(true)}
                  isInvalid={showInitialsError}
                  disabled={isSaving}
                  css={{ width: 64 }}
                  data-test-subj="serviceAccountInitialsInput"
                />
              </EuiFormRow>
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiFormRow
                id={colorId}
                fullWidth
                label={i18n.translate(
                  'xpack.security.management.serviceAccounts.create.colorLabel',
                  { defaultMessage: 'Color' }
                )}
                labelAppend={
                  <EuiButtonEmpty
                    onClick={() => setColorOverride(getRandomColor())}
                    size="xs"
                    flush="right"
                    css={{ height: euiTheme.base }}
                    isDisabled={isSaving}
                    data-test-subj="serviceAccountColorRandomize"
                  >
                    <FormattedMessage
                      id="xpack.security.management.serviceAccounts.create.randomizeButton"
                      defaultMessage="Randomize"
                    />
                  </EuiButtonEmpty>
                }
                isInvalid={showColorError}
                error={colorError}
              >
                <EuiColorPicker
                  color={color}
                  onChange={(value) => setColorOverride(value)}
                  onBlur={() => setColorTouched(true)}
                  fullWidth
                  isInvalid={showColorError}
                  disabled={isSaving}
                  data-test-subj="serviceAccountColorInput"
                />
              </EuiFormRow>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiFormRow
            id={rolesId}
            fullWidth
            label={
              <>
                <span id={`${rolesId}-label-text`}>
                  {i18n.translate('xpack.security.management.serviceAccounts.create.rolesLabel', {
                    defaultMessage: 'Set privileges',
                  })}
                </span>{' '}
                <EuiIconTip
                  type="info"
                  aria-label={i18n.translate(
                    'xpack.security.management.serviceAccounts.create.rolePrivilegesHelpLabel',
                    { defaultMessage: 'About role privileges' }
                  )}
                  content={
                    isServerless ? (
                      <FormattedMessage
                        id="xpack.security.management.serviceAccounts.create.serverlessRolesHelpDescription"
                        defaultMessage="An account can only use privileges allowed by both its selected roles and your access at creation time. Selecting a role does not grant privileges you do not have."
                      />
                    ) : (
                      <FormattedMessage
                        id="xpack.security.management.serviceAccounts.create.rolesHelpDescription"
                        defaultMessage="The account receives the privileges granted by its selected roles."
                      />
                    )
                  }
                />
              </>
            }
            labelAppend={
              createRoleUrl ? (
                <EuiText size="xs" component="span">
                  <EuiLink
                    href={createRoleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-test-subj="createServiceAccountRoleLink"
                  >
                    <FormattedMessage
                      id="xpack.security.management.serviceAccounts.create.createRoleLinkText"
                      defaultMessage="Create new role"
                    />
                  </EuiLink>
                </EuiText>
              ) : undefined
            }
            isInvalid={
              (hasSubmitted || hasTooManyRoles || unavailableRoleNames.length > 0) && isRolesInvalid
            }
            error={rolesError}
          >
            <ServiceAccountRoleSelector
              aria-labelledby={`${rolesId}-label-text`}
              isInvalid={
                (hasSubmitted || hasTooManyRoles || unavailableRoleNames.length > 0) &&
                isRolesInvalid
              }
              availableRoles={availableRoles.value ?? []}
              selectedRoleNames={roles}
              onChange={setRoles}
              isLoading={availableRoles.loading}
              isDisabled={isSaving || availableRoles.loading || Boolean(availableRoles.error)}
            />
          </EuiFormRow>
          {availableRoles.error && (
            <>
              <EuiSpacer size="m" />
              <KbnDangerCallout
                announceOnMount
                title={i18n.translate(
                  'xpack.security.management.serviceAccounts.create.loadRolesErrorMessage',
                  { defaultMessage: 'Unable to load roles.' }
                )}
              />
            </>
          )}
          {(availableRoles.error || unavailableRoleNames.length > 0) && (
            <EuiButtonEmpty
              onClick={availableRoles.retry}
              isDisabled={isSaving || availableRoles.loading}
              iconType="refresh"
              size="s"
              data-test-subj="refreshServiceAccountRolesButton"
            >
              <FormattedMessage
                id="xpack.security.management.serviceAccounts.create.refreshRolesButtonLabel"
                defaultMessage="Refresh roles"
              />
            </EuiButtonEmpty>
          )}
        </EuiForm>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              flush="right"
              onClick={onClose}
              isDisabled={isSaving}
              data-test-subj="createServiceAccountCancel"
            >
              <FormattedMessage
                id="xpack.security.management.serviceAccounts.create.cancelButtonLabel"
                defaultMessage="Cancel"
              />
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              type="submit"
              form={formId}
              isLoading={isSaving}
              isDisabled={
                isNameInvalid ||
                isInitialsInvalid ||
                isColorInvalid ||
                isRolesInvalid ||
                availableRoles.loading ||
                Boolean(availableRoles.error)
              }
              data-test-subj="createServiceAccountSubmit"
            >
              <FormattedMessage
                id="xpack.security.management.serviceAccounts.create.submitButtonLabel"
                defaultMessage="Create account"
              />
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
