/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef } from 'react';
import { FormProvider, useController } from 'react-hook-form';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiCheckableCard,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormFieldset,
  EuiFormRow,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiSteps,
  EuiText,
  EuiTextArea,
  mathWithUnits,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useKibana } from '../../../hooks/use_kibana';
import { toFormStorageType } from '../../../telemetry/unit_value_sets';
import type { DestinationsController } from './destinations_context';
import { getDestinationTypeSteps } from './destination_type_fields';
import {
  DESTINATION_TYPE_DEFINITIONS,
  type DestinationTypeDefinition,
} from './destination_type_registry';
import type { DestinationCreationFormData } from './types';
import { useDestinationCreationForm } from './use_destination_creation_form';

const CREATE_DESTINATION_MODAL_WIDTH = 576;
/** Unit schema `description` limit. */
const MAX_DESCRIPTION_LENGTH = 10000;

interface FormRowChildProps {
  id?: string;
  'aria-describedby'?: string;
}

const DestinationNameInput = ({
  isInvalid,
  disabled,
  ...rowProps
}: FormRowChildProps & { isInvalid: boolean; disabled: boolean }) => {
  const {
    field: { value, onChange, onBlur, ref },
  } = useController<DestinationCreationFormData, 'destinationName'>({ name: 'destinationName' });
  return (
    <EuiFieldText
      {...rowProps}
      fullWidth
      value={value}
      inputRef={ref}
      disabled={disabled}
      isInvalid={isInvalid}
      onChange={onChange}
      onBlur={onBlur}
      data-test-subj="streamsCreateDestinationName"
    />
  );
};

const DescriptionInput = ({ disabled, ...rowProps }: FormRowChildProps & { disabled: boolean }) => {
  const {
    field: { value, onChange, onBlur, ref },
  } = useController<DestinationCreationFormData, 'description'>({ name: 'description' });
  return (
    <EuiTextArea
      {...rowProps}
      fullWidth
      rows={3}
      value={value}
      inputRef={ref}
      maxLength={MAX_DESCRIPTION_LENGTH}
      disabled={disabled}
      onChange={onChange}
      onBlur={onBlur}
      data-test-subj="streamsCreateDestinationDescription"
    />
  );
};

const STORAGE_KIND_LABEL = i18n.translate('xpack.streams.destinations.storageKindLabel', {
  defaultMessage: "Where will this destination's data live?",
});

// The description sits in the label because EuiCheckableCard puts a fixed 16px gap before `children`.
const StorageCardLabel = ({ label, description, badge }: DestinationTypeDefinition) => (
  <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
    <EuiFlexItem>
      <EuiText size="s">
        <strong>{label}</strong>
      </EuiText>
      <EuiText size="xs" color="subdued">
        {description}
      </EuiText>
    </EuiFlexItem>
    {badge && (
      <EuiFlexItem grow={false}>
        <EuiBadge color="hollow">{badge}</EuiBadge>
      </EuiFlexItem>
    )}
  </EuiFlexGroup>
);

interface CreateDestinationModalProps {
  destinations: Pick<
    DestinationsController,
    | 'createDestination'
    | 'changeDestinationForm'
    | 'unitDefinition'
    | 'reservedUnitDefinition'
    | 'reservedIds'
    | 'isUnitSaving'
    | 'apiKeyError'
    | 'persistenceError'
    | 'remoteDestinationError'
    | 'remoteDestinationWarning'
    | 'isCreatingDestination'
    | 'isCheckingDestination'
    | 'isCreateFailed'
  >;
  entryPoint: 'map' | 'destinations_tab';
  onClose: () => void;
}

export const CreateDestinationModal = ({
  destinations,
  entryPoint,
  onClose,
}: CreateDestinationModalProps) => {
  const {
    createDestination,
    changeDestinationForm,
    unitDefinition,
    reservedUnitDefinition,
    reservedIds,
    isUnitSaving,
    persistenceError,
    apiKeyError,
    remoteDestinationError,
    remoteDestinationWarning,
    isCreatingDestination,
    isCheckingDestination,
    isCreateFailed,
  } = destinations;
  const isBusy = isCreatingDestination || isCheckingDestination;
  const { euiTheme } = useEuiTheme();
  const modalStyles = css({
    inlineSize: CREATE_DESTINATION_MODAL_WIDTH,
    // EuiModal caps height at 75vh, so the longer forms scroll on a laptop. Keep an xxl margin instead.
    maxBlockSize: `calc(100vh - ${mathWithUnits(euiTheme.size.xxl, (xxl) => xxl * 2)})`,
  });
  // EuiSteps pads the last step's bottom by xl + s, so the modal scrolls into blank space. Keep `base`
  // (the Figma gap) and clip the rest, since a negative margin alone still counts toward scroll height.
  const formStyles = css({ overflow: 'hidden' });
  const stepsStyles = css({
    marginBlockEnd: mathWithUnits(
      [euiTheme.size.xl, euiTheme.size.s, euiTheme.size.base],
      (xl, s, base) => -(xl + s - base)
    ),
    // Step content also gets a `base` right padding that Figma doesn't have, which wraps the card copy.
    marginInlineEnd: mathWithUnits(euiTheme.size.base, (base) => -base),
  });
  const modalTitleId = useGeneratedHtmlId({ prefix: 'streamsCreateDestinationModalTitle' });
  const formId = useGeneratedHtmlId({ prefix: 'streamsCreateDestinationForm' });
  const {
    methods,
    formData: { storageKind },
    formErrors: validationErrors,
    canSubmit,
  } = useDestinationCreationForm({
    unitDefinition: reservedUnitDefinition,
    mapUnitDefinition: unitDefinition,
    reservedIds,
  });
  const { watch } = methods;
  // The warning accepts the form it was shown for. Any edit means the next Create checks again.
  useEffect(() => {
    if (!remoteDestinationWarning) {
      return;
    }
    const subscription = watch(() => changeDestinationForm());
    return () => subscription.unsubscribe();
  }, [watch, remoteDestinationWarning, changeDestinationForm]);
  // The destination being saved is already in the unit, so its own name would read as taken.
  const formErrors = isCreatingDestination ? {} : validationErrors;
  const { destinationName: destinationNameError } = formErrors;
  const destinationNameErrorText =
    destinationNameError === 'required'
      ? i18n.translate('xpack.streams.destinations.destinationNameRequiredErrorMessage', {
          defaultMessage: 'Enter a destination name.',
        })
      : destinationNameError === 'duplicate'
        ? i18n.translate('xpack.streams.destinations.destinationNameDuplicateErrorMessage', {
            defaultMessage: 'A destination with this name already exists.',
          })
        : destinationNameError === 'tooLong'
          ? i18n.translate('xpack.streams.destinations.destinationNameTooLongErrorMessage', {
              defaultMessage: 'This name is too long for this destination type.',
            })
          : destinationNameError === 'credentialConflict'
            ? i18n.translate(
                'xpack.streams.destinations.destinationNameCredentialConflictErrorMessage',
                {
                  defaultMessage: 'This name conflicts with an existing credential.',
                }
              )
            : undefined;
  const createError = apiKeyError ?? remoteDestinationError ?? persistenceError;
  const {
    services: { telemetryClient },
  } = useKibana();

  const hasReportedStart = useRef(false);
  useEffect(() => {
    if (hasReportedStart.current) return;
    hasReportedStart.current = true;
    telemetryClient.trackDestinationCreateStarted({ entry_point: entryPoint });
  }, [telemetryClient, entryPoint]);

  // A successful create closes through the machine, not onClose, so every onClose here is a cancel.
  const handleClose = () => {
    telemetryClient.trackDestinationCreateCancelled({
      storage_type: toFormStorageType(storageKind),
      last_step: createError ? 'error' : 'form',
    });
    onClose();
  };
  const calloutMessage = createError ?? remoteDestinationWarning;
  // Create sits below the details step, so the body is usually scrolled past the callout. Create is
  // also disabled while it runs, which drops focus to the body, so the callout takes it.
  const revealCallout = useCallback(
    (callout: HTMLDivElement | null) => {
      if (!calloutMessage || !callout) {
        return;
      }
      callout.scrollIntoView({ block: 'nearest' });
      if (document.activeElement === document.body) {
        callout.focus({ preventScroll: true });
      }
    },
    [calloutMessage]
  );

  return (
    <EuiModal
      aria-labelledby={modalTitleId}
      onClose={isCreatingDestination ? () => undefined : handleClose}
      maxWidth={CREATE_DESTINATION_MODAL_WIDTH}
      css={modalStyles}
      data-test-subj="streamsCreateDestinationModal"
    >
      <EuiModalHeader>
        <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiModalHeaderTitle id={modalTitleId}>
              <FormattedMessage
                id="xpack.streams.destinations.createDestinationModalTitle"
                defaultMessage="Create destination"
              />
            </EuiModalHeaderTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              <FormattedMessage
                id="xpack.streams.destinations.createDestinationModalSubtitle"
                defaultMessage="Choose where your data lives and how it's organized."
              />
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiModalHeader>
      <EuiModalBody>
        {createError && (
          <div ref={revealCallout} tabIndex={-1}>
            <KbnDangerCallout
              announceOnMount
              title={
                isCreateFailed
                  ? i18n.translate('xpack.streams.destinations.createDestinationUnconfirmedTitle', {
                      defaultMessage: 'Could not confirm destination creation',
                    })
                  : apiKeyError
                    ? i18n.translate(
                        'xpack.streams.destinations.createDestinationApiKeyFailedTitle',
                        {
                          defaultMessage: 'Could not create an API key for this destination',
                        }
                      )
                    : i18n.translate('xpack.streams.destinations.createDestinationFailedTitle', {
                        defaultMessage: 'Could not create the destination',
                      })
              }
              text={createError}
            />
            <EuiSpacer size="s" />
          </div>
        )}
        {!createError && remoteDestinationWarning && (
          <div ref={revealCallout} tabIndex={-1}>
            <KbnWarningCallout
              announceOnMount
              size="s"
              title={i18n.translate(
                'xpack.streams.destinations.createDestinationRemoteUnverifiedTitle',
                { defaultMessage: 'Could not verify the remote cluster' }
              )}
              text={i18n.translate(
                'xpack.streams.destinations.createDestinationRemoteUnverifiedText',
                {
                  defaultMessage:
                    '{warning} To add the destination anyway, click Create destination again.',
                  values: { warning: remoteDestinationWarning },
                }
              )}
              data-test-subj="streamsCreateDestinationRemoteUnverified"
            />
            <EuiSpacer size="s" />
          </div>
        )}
        {isCreateFailed ? (
          <EuiText size="s" color="subdued">
            <FormattedMessage
              id="xpack.streams.destinations.destinationSaveUnconfirmedDescription"
              defaultMessage="Kibana could not confirm whether the destination was saved. Close this dialog and refresh the Destinations list before trying again."
            />
          </EuiText>
        ) : (
          <FormProvider {...methods}>
            <EuiForm
              css={formStyles}
              id={formId}
              component="form"
              noValidate
              onSubmit={methods.handleSubmit(createDestination)}
            >
              <EuiSteps
                css={stepsStyles}
                titleSize="xxs"
                headingElement="h3"
                data-test-subj="streamsCreateDestinationSteps"
                steps={[
                  {
                    title: STORAGE_KIND_LABEL,
                    children: (
                      <EuiFormFieldset legend={{ children: STORAGE_KIND_LABEL, display: 'hidden' }}>
                        <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
                          {DESTINATION_TYPE_DEFINITIONS.filter(
                            (definition) => definition.available
                          ).map((definition) => (
                            <EuiFlexItem key={definition.storageKind} grow={false}>
                              <EuiCheckableCard
                                id={`streamsDestinationStorage-${definition.storageKind}`}
                                name="destinationStorageKind"
                                label={<StorageCardLabel {...definition} />}
                                checked={storageKind === definition.storageKind}
                                disabled={isBusy}
                                onChange={() =>
                                  methods.setValue('storageKind', definition.storageKind, {
                                    shouldDirty: true,
                                  })
                                }
                                data-test-subj={definition.testSubject}
                              />
                            </EuiFlexItem>
                          ))}
                        </EuiFlexGroup>
                      </EuiFormFieldset>
                    ),
                  },
                  ...getDestinationTypeSteps({
                    storageKind,
                    errors: formErrors,
                    disabled: isBusy,
                  }),
                  {
                    title: i18n.translate(
                      'xpack.streams.destinations.destinationDetailsStepTitle',
                      { defaultMessage: 'Destination details' }
                    ),
                    children: (
                      <>
                        <EuiFormRow
                          fullWidth
                          label={i18n.translate(
                            'xpack.streams.destinations.destinationNameFieldLabel',
                            { defaultMessage: 'Name' }
                          )}
                          helpText={i18n.translate(
                            'xpack.streams.destinations.destinationNameHelpDescription',
                            {
                              defaultMessage:
                                "Permanent once created. Destinations can't be renamed.",
                            }
                          )}
                          isInvalid={Boolean(destinationNameErrorText)}
                          error={destinationNameErrorText}
                          id="streamsCreateDestinationNameRow"
                        >
                          <DestinationNameInput
                            isInvalid={Boolean(destinationNameErrorText)}
                            disabled={isBusy}
                          />
                        </EuiFormRow>
                        <EuiFormRow
                          fullWidth
                          label={i18n.translate('xpack.streams.destinations.descriptionLabel', {
                            defaultMessage: 'Description',
                          })}
                          labelAppend={
                            <EuiText size="xs" color="subdued">
                              {i18n.translate(
                                'xpack.streams.destinations.descriptionOptionalLabel',
                                { defaultMessage: 'Optional' }
                              )}
                            </EuiText>
                          }
                          id="streamsCreateDestinationDescriptionRow"
                        >
                          <DescriptionInput disabled={isBusy} />
                        </EuiFormRow>
                      </>
                    ),
                  },
                ]}
              />
            </EuiForm>
          </FormProvider>
        )}
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty
          onClick={handleClose}
          isDisabled={isCreatingDestination}
          data-test-subj="streamsCreateDestinationCancel"
        >
          <FormattedMessage
            id="xpack.streams.destinations.cancelButtonLabel"
            defaultMessage="Cancel"
          />
        </EuiButtonEmpty>
        {!isCreateFailed && (
          <EuiButton
            fill
            type="submit"
            form={formId}
            isLoading={isBusy}
            isDisabled={!canSubmit || isUnitSaving || isBusy}
            data-test-subj="streamsCreateDestinationSubmit"
          >
            <FormattedMessage
              id="xpack.streams.destinations.createDestinationButtonLabel"
              defaultMessage="Create destination"
            />
          </EuiButton>
        )}
      </EuiModalFooter>
    </EuiModal>
  );
};
