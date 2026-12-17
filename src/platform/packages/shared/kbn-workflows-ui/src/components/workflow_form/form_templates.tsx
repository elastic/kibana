/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIconTip,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import type {
  ArrayFieldItemTemplateProps,
  ArrayFieldTemplateProps,
  FieldTemplateProps,
  IconButtonProps,
  ObjectFieldTemplateProps,
  RJSFSchema,
  SubmitButtonProps,
  TemplatesType,
} from '@rjsf/utils';
import { getSubmitButtonOptions } from '@rjsf/utils';
import React from 'react';
import { i18n } from '@kbn/i18n';
import { CheckboxesWidget, HiddenWidget, JsonObjectField, RadioWidget } from './form_widgets';

const moveUpLabel = i18n.translate('workflowsUi.workflowForm.array.moveUp', {
  defaultMessage: 'Move up',
});
const moveDownLabel = i18n.translate('workflowsUi.workflowForm.array.moveDown', {
  defaultMessage: 'Move down',
});
const copyLabel = i18n.translate('workflowsUi.workflowForm.array.copy', {
  defaultMessage: 'Copy item',
});
const removeLabel = i18n.translate('workflowsUi.workflowForm.array.remove', {
  defaultMessage: 'Remove item',
});
const addLabel = i18n.translate('workflowsUi.workflowForm.array.add', {
  defaultMessage: 'Add item',
});
const clearLabel = i18n.translate('workflowsUi.workflowForm.clear', { defaultMessage: 'Clear' });

const ROOT_ID = 'root';

/** The page state that the form templates read. */
export interface WorkflowFormContext {
  isSubmitting: boolean;
  /** An author's preview: the submit button is shown but disabled. */
  isPreview?: boolean;
}

/**
 * One field in an EUI form row. Every author text (label, description, help) renders as plain
 * text, so markdown and HTML in the YAML stay text.
 */
const FieldTemplate = ({
  id,
  label,
  displayLabel,
  rawDescription,
  rawHelp,
  rawErrors,
  required,
  hidden,
  schema,
  uiSchema,
  children,
}: FieldTemplateProps) => {
  // RJSF sets `hidden` only for the widget name. The page resolves names to components.
  if (hidden || uiSchema?.['ui:widget'] === HiddenWidget) {
    return <div hidden>{children}</div>;
  }
  // An object lays out its own fields. A leaf field, a list, or a JSON object gets a form row.
  const isJsonObject = uiSchema?.['ui:field'] === JsonObjectField;
  if (schema.type === 'object' && !isJsonObject) {
    return children;
  }
  // RJSF hides the label of a list and a JSON object, but they need their name above them.
  const showLabel = displayLabel || schema.type === 'array' || isJsonObject;
  // EUI help pattern: the description is the hint under the field, and `ui:help` is a tooltip
  // next to the label. A field without a label row (a checkbox) shows both under the field.
  const showHelpTip = showLabel && Boolean(rawHelp);
  const helpText = [rawDescription, showHelpTip ? undefined : rawHelp].filter(Boolean).join(' ');
  // A group of controls is named by a legend. A single control by a label for its id.
  const widget = uiSchema?.['ui:widget'];
  const isGroup = schema.type === 'array' || widget === RadioWidget || widget === CheckboxesWidget;
  return (
    <EuiFormRow
      id={id}
      labelType={isGroup ? 'legend' : 'label'}
      label={
        showLabel ? (
          <>
            {label}
            {showHelpTip && (
              <>
                {' '}
                <EuiIconTip content={rawHelp} position="right" />
              </>
            )}
          </>
        ) : undefined
      }
      labelAppend={
        showLabel && required ? (
          <EuiText size="xs" color="subdued">
            {i18n.translate('workflowsUi.workflowForm.required', { defaultMessage: 'Required' })}
          </EuiText>
        ) : undefined
      }
      helpText={helpText || undefined}
      isInvalid={Boolean(rawErrors?.length)}
      error={rawErrors}
      fullWidth
    >
      {children}
    </EuiFormRow>
  );
};

/** The root object draws only its fields: the page draws the heading. A nested object gets a titled group. */
const ObjectFieldTemplate = ({
  properties,
  title,
  description,
  fieldPathId,
}: ObjectFieldTemplateProps) => {
  const fields = (
    <EuiFlexGroup direction="column" gutterSize="m">
      {properties
        .filter((property) => !property.hidden)
        .map((property) => (
          <div key={property.name}>{property.content}</div>
        ))}
    </EuiFlexGroup>
  );
  if (fieldPathId.$id === ROOT_ID) {
    return fields;
  }
  return (
    <EuiPanel hasBorder paddingSize="m">
      {title && (
        <EuiTitle size="xxs">
          <h3>{title}</h3>
        </EuiTitle>
      )}
      {typeof description === 'string' && description && (
        <EuiText size="xs" color="subdued">
          <p>{description}</p>
        </EuiText>
      )}
      {(title || description) && <EuiSpacer size="s" />}
      {fields}
    </EuiPanel>
  );
};

interface IconActionProps {
  iconType: string;
  label: string;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  isDisabled?: boolean;
  color?: 'danger';
}

const IconAction = ({ iconType, label, onClick, isDisabled, color }: IconActionProps) => (
  <EuiToolTip content={label} disableScreenReaderOutput>
    <EuiButtonIcon
      iconType={iconType}
      aria-label={label}
      color={color}
      isDisabled={isDisabled}
      onClick={onClick}
    />
  </EuiToolTip>
);

const ArrayFieldItemTemplate = ({
  children,
  buttonsProps,
  hasToolbar,
  disabled,
  readonly,
}: ArrayFieldItemTemplateProps) => {
  const { hasMoveUp, hasMoveDown, hasCopy, hasRemove } = buttonsProps;
  const isLocked = Boolean(disabled || readonly);
  return (
    <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
      <EuiFlexItem>{children}</EuiFlexItem>
      {hasToolbar && (
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="xs" responsive={false}>
            {(hasMoveUp || hasMoveDown) && (
              <>
                <IconAction
                  iconType="chevronSingleUp"
                  label={moveUpLabel}
                  isDisabled={isLocked || !hasMoveUp}
                  onClick={buttonsProps.onMoveUpItem}
                />
                <IconAction
                  iconType="chevronSingleDown"
                  label={moveDownLabel}
                  isDisabled={isLocked || !hasMoveDown}
                  onClick={buttonsProps.onMoveDownItem}
                />
              </>
            )}
            {hasCopy && (
              <IconAction
                iconType="copy"
                label={copyLabel}
                isDisabled={isLocked}
                onClick={buttonsProps.onCopyItem}
              />
            )}
            {hasRemove && (
              <IconAction
                iconType="trash"
                color="danger"
                label={removeLabel}
                isDisabled={isLocked}
                onClick={buttonsProps.onRemoveItem}
              />
            )}
          </EuiFlexGroup>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};

/** The form row around a list shows its label and errors, so the list draws only items and Add. */
const ArrayFieldTemplate = ({
  items,
  canAdd,
  onAddClick,
  disabled,
  readonly,
}: ArrayFieldTemplateProps) => (
  <EuiFlexGroup direction="column" gutterSize="s">
    {items}
    {canAdd && (
      <div>
        <EuiButtonEmpty
          iconType="plus"
          size="s"
          flush="left"
          onClick={onAddClick}
          isDisabled={disabled || readonly}
          data-test-subj="workflowPageArrayAdd"
        >
          {addLabel}
        </EuiButtonEmpty>
      </div>
    )}
  </EuiFlexGroup>
);

/** EUI icon buttons for the places RJSF draws a button outside a list item. */
const iconButton = (iconType: string, label: string) => {
  const IconButton = ({ onClick, disabled }: IconButtonProps) => (
    <IconAction
      iconType={iconType}
      label={label}
      isDisabled={disabled}
      onClick={onClick as React.MouseEventHandler<HTMLButtonElement> | undefined}
    />
  );
  IconButton.displayName = `IconButton(${iconType})`;
  return IconButton;
};

const SubmitButton = ({
  uiSchema,
  registry,
}: SubmitButtonProps<unknown, RJSFSchema, WorkflowFormContext>) => {
  const { norender, submitText } = getSubmitButtonOptions(uiSchema);
  if (norender) {
    return null;
  }
  return (
    <>
      <EuiSpacer size="l" />
      <EuiFlexGroup justifyContent="flexEnd" responsive={false}>
        <EuiButton
          type="submit"
          fill
          isLoading={registry.formContext.isSubmitting}
          isDisabled={registry.formContext.isPreview}
          data-test-subj="workflowPageSubmit"
        >
          {submitText}
        </EuiButton>
      </EuiFlexGroup>
    </>
  );
};

export const pageTemplates: Partial<TemplatesType> = {
  FieldTemplate,
  ObjectFieldTemplate,
  ArrayFieldTemplate,
  ArrayFieldItemTemplate,
  ButtonTemplates: {
    SubmitButton,
    AddButton: iconButton('plus', addLabel),
    RemoveButton: iconButton('trash', removeLabel),
    MoveUpButton: iconButton('chevronSingleUp', moveUpLabel),
    MoveDownButton: iconButton('chevronSingleDown', moveDownLabel),
    CopyButton: iconButton('copy', copyLabel),
    ClearButton: iconButton('cross', clearLabel),
  },
};
