/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FormEvent, FunctionComponent, ReactNode } from 'react';
import React, { useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiIconTip,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiTextArea,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { validateQuery } from '@kbn/esql-language';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import {
  createEsqlViewsManagementClient,
  ESQL_VIEW_ALREADY_EXISTS_ERROR_TYPE,
  EsqlViewsClientError,
  MAX_ESQL_VIEW_DESCRIPTION_LENGTH,
  MAX_ESQL_VIEW_QUERY_LENGTH,
  validateEsqlViewName,
  type EsqlViewNameValidationError,
} from '@kbn/esql-utils';
import type { ESQLEditorDeps } from '../types';
import { ESQLEditorTelemetryService, type ViewCreatedSource } from '../telemetry/telemetry_service';
import {
  applyViewErrorTitle,
  cancelButtonLabel,
  closeButtonLabel,
  createButtonLabel,
  createErrorTitle,
  createSuccessTitle,
  createViewLabel,
  createWarningTitle,
  descriptionDescription,
  descriptionLabel,
  descriptionPlaceholder,
  descriptionTooLongErrorMessage,
  errorDetailsAriaLabel,
  nameConflictErrorMessage,
  nameDescription,
  nameInvalidFormatErrorMessage,
  nameLabel,
  namePlaceholder,
  nameRequiredErrorMessage,
  nameTooLongErrorMessage,
  queryLabel,
  querySyntaxErrorMessage,
  queryTooLongErrorMessage,
  viewAlreadyExistsErrorMessage,
} from './create_view_i18n';

// A long warning must not set the modal's shrink-to-fit width. Zero intrinsic size
// plus min-inline-size 100% makes it wrap to the width the form already establishes.
const validationWarningStyles = css({
  inlineSize: 0,
  minInlineSize: '100%',
  overflowWrap: 'anywhere',
});

const getNameValidationMessage = (
  validationError: EsqlViewNameValidationError | undefined
): string | undefined => {
  switch (validationError) {
    case 'required':
      return nameRequiredErrorMessage;
    case 'invalidFormat':
      return nameInvalidFormatErrorMessage;
    case 'tooLong':
      return nameTooLongErrorMessage;
    default:
      return undefined;
  }
};

type NameConflict = { type: 'existingView' } | { type: 'otherResource'; details: string };

interface CreateViewModalProps {
  query: string;
  onClose: () => void;
  onSaved?: (viewName: string) => void | Promise<void>;
  /** Reported with the created-view telemetry event. */
  source: ViewCreatedSource;
}

export const CreateViewModal: FunctionComponent<CreateViewModalProps> = ({
  query,
  onClose,
  onSaved,
  source,
}) => {
  const modalTitleId = useGeneratedHtmlId();
  const formId = useGeneratedHtmlId();
  const {
    services: { core },
  } = useKibana<ESQLEditorDeps>();
  const client = useMemo(() => createEsqlViewsManagementClient(core.http), [core.http]);
  const telemetryService = useMemo(
    () => new ESQLEditorTelemetryService(core.analytics),
    [core.analytics]
  );

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isNameTouched, setIsNameTouched] = useState(false);
  const [nameConflict, setNameConflict] = useState<NameConflict>();
  const [saveError, setSaveError] = useState<string>();
  const [queryError, setQueryError] = useState<string>();
  const [validationWarnings, setValidationWarnings] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const handleClose = () => {
    if (!isSaving) {
      onClose();
    }
  };

  const nameValidationError = isNameTouched
    ? getNameValidationMessage(validateEsqlViewName(name))
    : undefined;
  const descriptionError =
    description.length > MAX_ESQL_VIEW_DESCRIPTION_LENGTH
      ? descriptionTooLongErrorMessage
      : undefined;

  const nameError: ReactNode =
    nameConflict?.type === 'existingView' ? (
      viewAlreadyExistsErrorMessage
    ) : nameConflict?.type === 'otherResource' ? (
      <span>
        {nameConflictErrorMessage}{' '}
        <span data-test-subj="saveAsViewNameConflictDetails">
          <EuiIconTip
            aria-label={errorDetailsAriaLabel}
            content={nameConflict.details}
            type="question"
          />
        </span>
      </span>
    ) : (
      nameValidationError
    );

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsNameTouched(true);
    setNameConflict(undefined);
    setSaveError(undefined);
    setQueryError(undefined);

    if (validateEsqlViewName(name) || description.length > MAX_ESQL_VIEW_DESCRIPTION_LENGTH) {
      return;
    }

    if (query.length > MAX_ESQL_VIEW_QUERY_LENGTH) {
      setQueryError(queryTooLongErrorMessage);
      return;
    }

    const { errors } = await validateQuery(query);
    if (errors.length > 0) {
      const [firstError] = errors;
      setQueryError(
        querySyntaxErrorMessage('text' in firstError ? firstError.text : firstError.message)
      );
      return;
    }

    setIsSaving(true);
    const hasDescription = description.trim().length > 0;
    let warnings: string[] = [];
    try {
      const result = await client.createView({
        name,
        query,
        description: hasDescription ? description : undefined,
        validate: true,
      });
      telemetryService.trackViewCreated({
        source,
        hasDescription,
        queryLength: query.length,
      });
      warnings = result.warnings ?? [];
    } catch (error) {
      if (error instanceof EsqlViewsClientError) {
        if (error.errorType === ESQL_VIEW_ALREADY_EXISTS_ERROR_TYPE) {
          setNameConflict({ type: 'existingView' });
        } else if (error.errorType === 'resource_already_exists_exception') {
          setNameConflict({ type: 'otherResource', details: error.message });
        } else {
          setSaveError(error.message);
        }
      } else {
        setSaveError(error instanceof Error ? error.message : String(error));
      }
      setIsSaving(false);
      return;
    }

    if (warnings.length > 0) {
      setValidationWarnings(warnings);
      setIsSaving(false);
    } else {
      core.notifications.toasts.addSuccess({ title: createSuccessTitle(name) });
    }
    try {
      await onSaved?.(name);
    } catch (error) {
      core.notifications.toasts.addError(
        error instanceof Error ? error : new Error(String(error)),
        {
          title: applyViewErrorTitle,
        }
      );
    }
    if (warnings.length > 0) {
      return;
    }
    setIsSaving(false);
    onClose();
  };

  return (
    <EuiModal aria-labelledby={modalTitleId} data-test-subj="saveAsViewModal" onClose={handleClose}>
      <EuiModalHeader>
        <EuiModalHeaderTitle id={modalTitleId}>{createViewLabel}</EuiModalHeaderTitle>
      </EuiModalHeader>

      <EuiModalBody>
        {validationWarnings.length > 0 && (
          <>
            <div css={validationWarningStyles}>
              <KbnWarningCallout
                announceOnMount
                data-test-subj="saveAsViewValidationWarning"
                size="s"
                text={validationWarnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
                title={createWarningTitle(name)}
              />
            </div>
            <EuiSpacer size="l" />
          </>
        )}
        {saveError && (
          <>
            <KbnDangerCallout
              announceOnMount
              data-test-subj="saveAsViewSaveError"
              size="s"
              text={<p>{saveError}</p>}
              title={createErrorTitle}
            />
            <EuiSpacer size="l" />
          </>
        )}
        <EuiForm component="form" id={formId} onSubmit={handleSubmit}>
          <EuiFormRow
            error={nameError}
            fullWidth
            helpText={nameDescription}
            isInvalid={Boolean(nameError)}
            label={nameLabel}
          >
            <EuiFieldText
              data-test-subj="saveAsViewNameInput"
              disabled={isSaving || validationWarnings.length > 0}
              fullWidth
              isInvalid={Boolean(nameError)}
              onChange={({ target }) => {
                setName(target.value);
                setIsNameTouched(true);
                setNameConflict(undefined);
                setSaveError(undefined);
              }}
              placeholder={namePlaceholder}
              value={name}
            />
          </EuiFormRow>

          <EuiFormRow
            error={descriptionError}
            fullWidth
            helpText={descriptionDescription}
            isInvalid={Boolean(descriptionError)}
            label={descriptionLabel}
          >
            <EuiTextArea
              data-test-subj="saveAsViewDescriptionInput"
              disabled={isSaving || validationWarnings.length > 0}
              fullWidth
              isInvalid={Boolean(descriptionError)}
              onChange={({ target }) => {
                setDescription(target.value);
                setSaveError(undefined);
              }}
              placeholder={descriptionPlaceholder}
              rows={2}
              value={description}
            />
          </EuiFormRow>

          <EuiFormRow
            fullWidth
            label={queryLabel}
            isInvalid={Boolean(queryError)}
            error={queryError}
          >
            <EuiCodeBlock
              data-test-subj="saveAsViewQueryPreview"
              fontSize="s"
              isCopyable
              language="esql"
              paddingSize="s"
            >
              {query}
            </EuiCodeBlock>
          </EuiFormRow>
        </EuiForm>
      </EuiModalBody>

      <EuiModalFooter>
        {validationWarnings.length > 0 ? (
          <EuiFlexGroup gutterSize="m" justifyContent="flexEnd">
            <EuiFlexItem grow={false}>
              <EuiButton data-test-subj="saveAsViewCloseButton" fill onClick={handleClose}>
                {closeButtonLabel}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        ) : (
          <EuiFlexGroup gutterSize="m" justifyContent="flexEnd">
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                data-test-subj="saveAsViewCancelButton"
                isDisabled={isSaving}
                onClick={handleClose}
              >
                {cancelButtonLabel}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                data-test-subj="saveAsViewSubmitButton"
                fill
                form={formId}
                isLoading={isSaving}
                type="submit"
              >
                {createButtonLabel}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        )}
      </EuiModalFooter>
    </EuiModal>
  );
};
