/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import moment from 'moment';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCallOut,
  EuiDatePicker,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTextArea,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { ANNOTATION_TYPES, ANNOTATION_TYPE_STYLES, validateNewAnnotation } from '../../common/annotations';
import type { AnnotationType, ApplicationAnnotation, NewAnnotation } from '../../common/annotations';
import { useFormatters } from '../hooks/use_formatters';
import { annotationTypeLabel } from './labels';

const TITLE = i18n.translate('xpack.digitalExperience.annotations.flyoutTitle', {
  defaultMessage: 'Annotations',
});

const ADD_TITLE = i18n.translate('xpack.digitalExperience.annotations.addTitle', {
  defaultMessage: 'Add an annotation',
});

const EXISTING_TITLE = i18n.translate('xpack.digitalExperience.annotations.existingTitle', {
  defaultMessage: 'In this time range',
});

const NO_ANNOTATIONS = i18n.translate('xpack.digitalExperience.annotations.none', {
  defaultMessage: 'No annotation starts in this time range.',
});

const VALIDATION_MESSAGES = {
  titleRequired: i18n.translate('xpack.digitalExperience.annotations.titleRequired', {
    defaultMessage: 'Enter a title.',
  }),
  invalidStart: i18n.translate('xpack.digitalExperience.annotations.invalidStart', {
    defaultMessage: 'Pick a start time.',
  }),
  endBeforeStart: i18n.translate('xpack.digitalExperience.annotations.endBeforeStart', {
    defaultMessage: 'The end has to be after the start.',
  }),
} as const;

const deleteLabel = (title: string): string =>
  i18n.translate('xpack.digitalExperience.annotations.delete', {
    defaultMessage: 'Delete annotation {title}',
    values: { title },
  });

const TYPE_OPTIONS = ANNOTATION_TYPES.map((type) => ({
  value: type,
  text: annotationTypeLabel(type),
}));

const toType = (value: string): AnnotationType =>
  ANNOTATION_TYPES.find((type) => type === value) ?? ANNOTATION_TYPES[0];

/** The form that adds an annotation; a range has an end, a point in time has none. */
function AnnotationForm({
  isSaving,
  onSave,
}: {
  isSaving: boolean;
  onSave: (annotation: Omit<NewAnnotation, 'serviceName'>) => void;
}) {
  const idPrefix = useGeneratedHtmlId({ prefix: 'digitalExperienceAnnotation' });
  const [type, setType] = useState<AnnotationType>('deployment');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [start, setStart] = useState(() => moment());
  const [isRange, setIsRange] = useState(false);
  const [end, setEnd] = useState(() => moment().add(15, 'minutes'));
  const [showErrors, setShowErrors] = useState(false);

  const problem = validateNewAnnotation({
    title,
    start: start.valueOf(),
    end: isRange ? end.valueOf() : undefined,
  });

  const submit = () => {
    if (problem) {
      setShowErrors(true);
      return;
    }
    onSave({
      type,
      title: title.trim(),
      description: description.trim() || undefined,
      start: start.valueOf(),
      end: isRange ? end.valueOf() : undefined,
    });
  };

  return (
    <EuiForm component="form" onSubmit={(event) => { event.preventDefault(); submit(); }} data-test-subj="digitalExperienceAnnotationForm">
      <EuiFormRow label={i18n.translate('xpack.digitalExperience.annotations.typeLabel', { defaultMessage: 'Type' })}>
        <EuiSelect
          options={TYPE_OPTIONS}
          value={type}
          onChange={(event) => setType(toType(event.target.value))}
          data-test-subj="digitalExperienceAnnotationType"
        />
      </EuiFormRow>
      <EuiFormRow
        label={i18n.translate('xpack.digitalExperience.annotations.titleLabel', { defaultMessage: 'Title' })}
        isInvalid={showErrors && problem === 'titleRequired'}
        error={VALIDATION_MESSAGES.titleRequired}
      >
        <EuiFieldText
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          isInvalid={showErrors && problem === 'titleRequired'}
          data-test-subj="digitalExperienceAnnotationTitle"
        />
      </EuiFormRow>
      <EuiFormRow
        label={i18n.translate('xpack.digitalExperience.annotations.descriptionLabel', { defaultMessage: 'Description' })}
      >
        <EuiTextArea
          rows={2}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          data-test-subj="digitalExperienceAnnotationDescription"
        />
      </EuiFormRow>
      <EuiFormRow
        label={i18n.translate('xpack.digitalExperience.annotations.startLabel', { defaultMessage: 'Start' })}
      >
        <EuiDatePicker
          showTimeSelect
          selected={start}
          onChange={(date) => date && setStart(date)}
          dateFormat="YYYY-MM-DD HH:mm"
          data-test-subj="digitalExperienceAnnotationStart"
        />
      </EuiFormRow>
      <EuiFormRow>
        <EuiSwitch
          id={`${idPrefix}-range`}
          label={i18n.translate('xpack.digitalExperience.annotations.rangeLabel', { defaultMessage: 'Covers a time range' })}
          checked={isRange}
          onChange={(event) => setIsRange(event.target.checked)}
          data-test-subj="digitalExperienceAnnotationRange"
        />
      </EuiFormRow>
      {isRange && (
        <EuiFormRow
          label={i18n.translate('xpack.digitalExperience.annotations.endLabel', { defaultMessage: 'End' })}
          isInvalid={showErrors && problem === 'endBeforeStart'}
          error={VALIDATION_MESSAGES.endBeforeStart}
        >
          <EuiDatePicker
            showTimeSelect
            selected={end}
            onChange={(date) => date && setEnd(date)}
            dateFormat="YYYY-MM-DD HH:mm"
            data-test-subj="digitalExperienceAnnotationEnd"
          />
        </EuiFormRow>
      )}
      <EuiSpacer size="m" />
      <EuiButton
        type="submit"
        fill
        isLoading={isSaving}
        data-test-subj="digitalExperienceAnnotationSave"
      >
        {i18n.translate('xpack.digitalExperience.annotations.save', { defaultMessage: 'Add annotation' })}
      </EuiButton>
    </EuiForm>
  );
}

/**
 * Lists the annotations of the time range, with a form that adds one and a button that deletes
 * one. Errors of the annotations API, such as a missing license, show in the flyout.
 */
export function AnnotationsFlyout({
  annotations,
  loadError,
  onCreate,
  onRemove,
  onClose,
}: {
  annotations: readonly ApplicationAnnotation[];
  loadError: Error | undefined;
  onCreate: (annotation: Omit<NewAnnotation, 'serviceName'>) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const { formatDate } = useFormatters();
  const [isSaving, setIsSaving] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const titleId = useGeneratedHtmlId({ prefix: 'digitalExperienceAnnotationsFlyoutTitle' });

  const run = async (action: () => Promise<void>) => {
    setIsSaving(true);
    setActionError(undefined);
    try {
      await action();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsSaving(false);
    }
  };

  const error = actionError ?? loadError?.message;

  return (
    <EuiFlyout
      size="s"
      onClose={onClose}
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceAnnotationsFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>{TITLE}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {error && (
          <>
            <EuiCallOut
              announceOnMount
              color="danger"
              size="s"
              title={error}
              data-test-subj="digitalExperienceAnnotationsError"
            />
            <EuiSpacer size="m" />
          </>
        )}
        <EuiTitle size="xs">
          <h3>{ADD_TITLE}</h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        <AnnotationForm isSaving={isSaving} onSave={(annotation) => run(() => onCreate(annotation))} />
        <EuiSpacer size="l" />
        <EuiTitle size="xs">
          <h3>{EXISTING_TITLE}</h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        {annotations.length === 0 ? (
          <EuiText size="s" color="subdued">
            {NO_ANNOTATIONS}
          </EuiText>
        ) : (
          annotations.map((annotation) => (
            <EuiFlexGroup
              key={annotation.id}
              gutterSize="s"
              alignItems="center"
              responsive={false}
              data-test-subj="digitalExperienceAnnotationRow"
            >
              <EuiFlexItem grow={false}>
                <EuiBadge color={ANNOTATION_TYPE_STYLES[annotation.type].color}>
                  {annotationTypeLabel(annotation.type)}
                </EuiBadge>
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="s">{annotation.title}</EuiText>
                <EuiText size="xs" color="subdued">
                  {formatDate(annotation.start)}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={deleteLabel(annotation.title)} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType="trash"
                    color="danger"
                    aria-label={deleteLabel(annotation.title)}
                    onClick={() => run(() => onRemove(annotation.id))}
                    data-test-subj="digitalExperienceAnnotationDelete"
                  />
                </EuiToolTip>
              </EuiFlexItem>
            </EuiFlexGroup>
          ))
        )}
        <EuiSpacer size="l" />
        <EuiButtonEmpty data-test-subj="digitalExperienceAnnotationsFlyoutCloseButton" onClick={onClose}>
          {i18n.translate('xpack.digitalExperience.annotations.close', { defaultMessage: 'Close' })}
        </EuiButtonEmpty>
      </EuiFlyoutBody>
    </EuiFlyout>
  );
}

/** The button that opens the annotations flyout, with the number of annotations in the range. */
export function AnnotationsButton({
  count,
  onClick,
}: {
  count: number;
  onClick: () => void;
}) {
  return (
    <EuiButtonEmpty
      size="xs"
      iconType="flag"
      onClick={onClick}
      data-test-subj="digitalExperienceAnnotationsButton"
    >
      {i18n.translate('xpack.digitalExperience.annotations.button', {
        defaultMessage: 'Annotations ({count})',
        values: { count },
      })}
    </EuiButtonEmpty>
  );
}
