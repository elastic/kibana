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
  EuiFormErrorText,
  EuiFormRow,
  EuiIconTip,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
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
import type { WorkflowFormFileUploadResponse } from '@kbn/workflows/common/forms';
import type { FormListOptions } from './form_schema';
import {
  CheckboxWidget,
  CheckboxesWidget,
  HiddenWidget,
  JsonObjectField,
  RadioWidget,
  RangeWidget,
  ToggleWidget,
} from './form_widgets';

const moveUpLabel = i18n.translate('workflowsFormRenderer.array.moveUp', {
  defaultMessage: 'Move up',
});
const moveDownLabel = i18n.translate('workflowsFormRenderer.array.moveDown', {
  defaultMessage: 'Move down',
});
const copyLabel = i18n.translate('workflowsFormRenderer.array.copy', {
  defaultMessage: 'Copy item',
});
const removeLabel = i18n.translate('workflowsFormRenderer.array.remove', {
  defaultMessage: 'Remove item',
});
const addLabel = i18n.translate('workflowsFormRenderer.array.add', { defaultMessage: 'Add item' });
const requiredLabel = i18n.translate('workflowsFormRenderer.required', {
  defaultMessage: 'Required',
});
const clearLabel = i18n.translate('workflowsFormRenderer.clear', { defaultMessage: 'Clear' });

const ROOT_ID = 'root';

/** A choice, a switch or a slider is read after its description, so the description sits above it. */
const DESCRIPTION_ABOVE_WIDGETS: ReadonlySet<unknown> = new Set([
  RadioWidget,
  CheckboxesWidget,
  ToggleWidget,
  RangeWidget,
]);

/** RJSF ends the path of a list item with its index. */
const isListItemPath = (path: ReadonlyArray<string | number>): boolean =>
  typeof path[path.length - 1] === 'number';

const getListOptions = (uiSchema: unknown): FormListOptions => {
  const options = (uiSchema as { 'ui:options'?: Partial<FormListOptions> } | undefined)?.[
    'ui:options'
  ];
  return { minItems: options?.minItems ?? 0, objectItems: options?.objectItems ?? false };
};

/**
 * EuiFormRow gives its child the field id. The control inside already has that id, so a wrapper
 * around the control drops it.
 */
const RowContent = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;

const RequiredBadge = () => (
  <EuiText size="xs" color="subdued">
    {requiredLabel}
  </EuiText>
);

/** The form state that the form templates read. */
export interface FormContext {
  isSubmitting: boolean;
  /** Uploads one file to the form and returns its token. */
  uploadFile?: (file: File) => Promise<WorkflowFormFileUploadResponse>;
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
  fieldPathId,
  children,
}: FieldTemplateProps) => {
  // RJSF sets `hidden` only for the widget name. The form resolves names to components.
  if (hidden || uiSchema?.['ui:widget'] === HiddenWidget) {
    return <div hidden>{children}</div>;
  }
  // An object lays out its own fields. A leaf field, a list, or a JSON object gets a form row.
  const isJsonObject = uiSchema?.['ui:field'] === JsonObjectField;
  if (schema.type === 'object' && !isJsonObject) {
    // An error of the object itself, such as no `oneOf` option matching, shows under its fields.
    return (
      <>
        {children}
        {rawErrors?.map((error) => (
          <EuiFormErrorText key={error}>{error}</EuiFormErrorText>
        ))}
      </>
    );
  }
  const widget = uiSchema?.['ui:widget'];
  // RJSF hides the label of a list and a JSON object, but they need their name above them.
  // A checkbox draws its label on the control, so its row has no label.
  const showLabel =
    widget !== CheckboxWidget && (displayLabel || schema.type === 'array' || isJsonObject);
  // EUI help pattern: the description is the hint under the field, and `ui:help` is a tooltip
  // next to the label. A field without a label row (a checkbox) shows both under the field.
  const showHelpTip = showLabel && Boolean(rawHelp);
  const descriptionAbove =
    showLabel &&
    Boolean(rawDescription) &&
    (schema.type === 'array' || DESCRIPTION_ABOVE_WIDGETS.has(widget));
  const helpText = [
    descriptionAbove ? undefined : rawDescription,
    showHelpTip ? undefined : rawHelp,
  ]
    .filter(Boolean)
    .join(' ');
  // RJSF marks every list item required. The list row shows whether the list is required.
  const showRequired = required && !isListItemPath(fieldPathId.path);
  // A list of items, not a list of choices, uses the list templates.
  const isItemList = schema.type === 'array' && widget !== CheckboxesWidget;
  // A group of controls is named by a legend. A single control by a label for its id.
  const isGroup = schema.type === 'array' || widget === RadioWidget || widget === CheckboxesWidget;
  // A checkbox draws its label on the control, so its Required badge sits on the same line.
  const control =
    widget === CheckboxWidget && showRequired ? (
      <RowContent>
        <EuiFlexGroup
          justifyContent="spaceBetween"
          alignItems="center"
          gutterSize="s"
          responsive={false}
        >
          <EuiFlexItem grow={false}>{children}</EuiFlexItem>
          <EuiFlexItem grow={false}>
            <RequiredBadge />
          </EuiFlexItem>
        </EuiFlexGroup>
      </RowContent>
    ) : (
      children
    );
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
      labelAppend={showLabel && showRequired ? <RequiredBadge /> : undefined}
      helpText={helpText || undefined}
      isInvalid={Boolean(rawErrors?.length)}
      error={rawErrors}
      fullWidth
    >
      {descriptionAbove ? (
        <RowContent>
          <EuiText size="xs" color="subdued">
            <p>{rawDescription}</p>
          </EuiText>
          {/* A list of items draws its own space above the first item. */}
          {!isItemList && <EuiSpacer size="s" />}
          {control}
        </RowContent>
      ) : (
        control
      )}
    </EuiFormRow>
  );
};

/** The title of a group, one heading level per depth. A list item is the smallest. */
const GroupTitle = ({
  title,
  depth,
  isListItem,
}: {
  title: string;
  depth: number;
  isListItem: boolean;
}) => {
  if (isListItem) {
    return (
      <EuiTitle size="xxxs">
        <h4>{title}</h4>
      </EuiTitle>
    );
  }
  return depth <= 1 ? (
    <EuiTitle size="xs">
      <h2>{title}</h2>
    </EuiTitle>
  ) : (
    <EuiTitle size="xxs">
      <h3>{title}</h3>
    </EuiTitle>
  );
};

/**
 * The root object draws only its fields: the form draws the heading. A nested object gets a
 * title over its fields, without a box. Space keeps groups apart: a group is close to its own
 * title and has more space below it than between its fields.
 */
const ObjectFieldTemplate = ({
  properties,
  title,
  description,
  fieldPathId,
  uiSchema,
}: ObjectFieldTemplateProps) => {
  const isRoot = fieldPathId.$id === ROOT_ID;
  const isHiddenWidget = (name: string) =>
    (uiSchema?.[name] as { 'ui:widget'?: unknown } | undefined)?.['ui:widget'] === HiddenWidget;
  const shown = properties.filter((property) => !property.hidden && !isHiddenWidget(property.name));
  // A hidden field still renders, outside the column, so it takes no gap.
  const hidden = properties.filter((property) => !property.hidden && isHiddenWidget(property.name));
  const fields = (
    <>
      <EuiFlexGroup direction="column" gutterSize={isRoot ? 'l' : 'm'}>
        {shown.map((property) => (
          <div key={property.name}>{property.content}</div>
        ))}
      </EuiFlexGroup>
      {hidden.map((property) => (
        <React.Fragment key={property.name}>{property.content}</React.Fragment>
      ))}
    </>
  );
  if (isRoot) {
    return fields;
  }
  const { path } = fieldPathId;
  const isListItem = isListItemPath(path);
  const hasDescription = typeof description === 'string' && Boolean(description);
  return (
    <div>
      {title && <GroupTitle title={title} depth={path.length} isListItem={isListItem} />}
      {hasDescription && (
        <EuiText size="xs" color="subdued">
          <p>{description}</p>
        </EuiText>
      )}
      {(title || hasDescription) && <EuiSpacer size="s" />}
      {fields}
      {/* A list draws the space between its items. */}
      {!isListItem && <EuiSpacer size="m" />}
    </div>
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
  totalItems,
  parentUiSchema,
}: ArrayFieldItemTemplateProps) => {
  const { hasMoveUp, hasMoveDown, hasCopy, hasRemove } = buttonsProps;
  const { minItems, objectItems } = getListOptions(parentUiSchema);
  const { euiTheme } = useEuiTheme();
  const isLocked = Boolean(disabled || readonly);
  // A list keeps at least `minItems` items, so no item can be removed at that count.
  const showRemove = hasRemove && totalItems > minItems;
  const showToolbar = hasToolbar && (hasMoveUp || hasMoveDown || hasCopy || showRemove);
  return (
    // The buttons line up with the title of a group item, and with the control of a single one.
    <EuiFlexGroup
      gutterSize="s"
      alignItems={objectItems ? 'flexStart' : 'flexEnd'}
      responsive={false}
    >
      <EuiFlexItem>{children}</EuiFlexItem>
      {showToolbar && (
        <EuiFlexItem
          grow={false}
          // An icon button is shorter than a control. This margin centers it on the control.
          css={objectItems ? undefined : css({ marginBottom: euiTheme.size.xs })}
        >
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
            {showRemove && (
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
  uiSchema,
}: ArrayFieldTemplateProps) => (
  <>
    {/* The list header is further from the first item than an item title is from its fields. */}
    {items.length > 0 && <EuiSpacer size="m" />}
    {/* Single controls are as far apart as the fields of a group. Items that are groups of
        fields are as far apart as the fields of the form. */}
    <EuiFlexGroup direction="column" gutterSize={getListOptions(uiSchema).objectItems ? 'l' : 'm'}>
      {items}
      {canAdd && (
        <div>
          <EuiButtonEmpty
            iconType="plus"
            size="s"
            flush="left"
            onClick={onAddClick}
            isDisabled={disabled || readonly}
            data-test-subj="workflowFormArrayAdd"
          >
            {addLabel}
          </EuiButtonEmpty>
        </div>
      )}
    </EuiFlexGroup>
  </>
);

/** EUI icon buttons for the places RJSF draws a button outside a list item. */
const iconButton =
  (iconType: string, label: string) =>
  ({ onClick, disabled }: IconButtonProps) => (
    <IconAction
      iconType={iconType}
      label={label}
      isDisabled={disabled}
      onClick={onClick as React.MouseEventHandler<HTMLButtonElement> | undefined}
    />
  );

const SubmitButton = ({
  uiSchema,
  registry,
}: SubmitButtonProps<unknown, RJSFSchema, FormContext>) => {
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
          data-test-subj="workflowFormSubmit"
        >
          {submitText}
        </EuiButton>
      </EuiFlexGroup>
    </>
  );
};

export const formTemplates: Partial<TemplatesType> = {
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
