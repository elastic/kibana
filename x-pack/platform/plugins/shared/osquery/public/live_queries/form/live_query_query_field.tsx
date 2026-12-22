/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEmpty } from 'lodash';
import type { EuiAccordionProps, UseEuiTheme } from '@elastic/eui';
import { EuiCodeBlock, EuiFormRow, EuiAccordion, EuiSpacer } from '@elastic/eui';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useController, useFormContext } from 'react-hook-form';
import { i18n } from '@kbn/i18n';
import { QUERY_TIMEOUT } from '../../../common/constants';
import { TimeoutField } from '../../form/timeout_field';
import type { LiveQueryFormFields } from '.';
import { OsqueryEditor } from '../../editor';
import { useKibana } from '../../common/lib/kibana';
import { ECSMappingEditorField } from '../../packs/queries/lazy_ecs_mapping_editor_field';
import type { SavedQueriesDropdownProps } from '../../saved_queries/saved_queries_dropdown';
import { SavedQueriesDropdown } from '../../saved_queries/saved_queries_dropdown';
import { canRunStoredQueries } from '../../common/permissions';

const euiCodeBlockCss = {
  minHeight: '100px',
};

const euiAccordionCss = ({ euiTheme }: UseEuiTheme) => ({
  '.euiAccordion__button': {
    color: euiTheme.colors.primary,
  },
  '.euiAccordion__childWrapper': {
    WebkitTransition: 'none',
  },
});

export interface LiveQueryQueryFieldProps {
  handleSubmitForm?: () => void;
  disabled?: boolean;
}

const LiveQueryQueryFieldComponent: React.FC<LiveQueryQueryFieldProps> = ({
  disabled,
  handleSubmitForm,
}) => {
  const { formState, watch, resetField, setValue, getValues } =
    useFormContext<LiveQueryFormFields>();
  const [advancedContentState, setAdvancedContentState] = useState<EuiAccordionProps['forceState']>(
    () => (isEmpty(formState.defaultValues?.ecs_mapping) ? 'closed' : 'open')
  );
  const permissions = useKibana().services.application.capabilities.osquery;
  const [queryType, savedQueryId] = watch(['queryType', 'savedQueryId']);

  // SQL value that was present when the saved query was last bound (on selection or initial load).
  // Comparing against this rather than the stored object's raw SQL keeps flyout entries working,
  // because their editor shows client-substituted SQL.
  const boundSqlRef = useRef<string | null>(null);

  const {
    field: { onChange, value },
    fieldState: { error },
  } = useController({
    name: 'query',
    rules: {
      required: {
        message: i18n.translate('xpack.osquery.pack.queryFlyoutForm.emptyQueryError', {
          defaultMessage: 'Query is a required field',
        }),
        value: queryType !== 'pack',
      },
    },
    defaultValue: '',
  });

  // Record the bound SQL when a savedQueryId is present on initial render
  useEffect(() => {
    if (savedQueryId && value && boundSqlRef.current === null) {
      boundSqlRef.current = value;
    }
  }, [savedQueryId, value]);

  const handleEditorChange = useCallback(
    (newValue: string | undefined) => {
      onChange(newValue);

      if (savedQueryId && boundSqlRef.current !== null && newValue !== boundSqlRef.current) {
        // setValue clears the field without restoring the default registered at bind time;
        // resetField() would restore the saved-query ID that was set as the default value.
        setValue('savedQueryId', undefined);
        boundSqlRef.current = null;
      }
    },
    [onChange, savedQueryId, setValue]
  );

  const handleSavedQueryChange: SavedQueriesDropdownProps['onChange'] = useCallback(
    (savedQuery) => {
      if (savedQuery) {
        resetField('query', { defaultValue: savedQuery.query });
        resetField('savedQueryId', { defaultValue: savedQuery.savedQueryId });
        resetField('ecs_mapping', { defaultValue: savedQuery.ecs_mapping ?? {} });
        resetField('timeout', { defaultValue: savedQuery.timeout ?? QUERY_TIMEOUT.DEFAULT });

        // Record the SQL at bind time so we can detect divergence on edit
        boundSqlRef.current = savedQuery.query ?? null;

        if (!isEmpty(savedQuery.ecs_mapping)) {
          setAdvancedContentState('open');
        }
      } else {
        // The bind branch registered these as field defaults, so a bare resetField() would restore
        // the cleared saved query's id, mapping and timeout and the server would run its stored SQL.
        // The SQL stays editable, so keep the current text but drop it (and the id) as defaults;
        // otherwise a later resetField() from the parent (mode switch) would resurrect them.
        const currentQuery = getValues('query');
        resetField('savedQueryId', { defaultValue: null });
        resetField('query', { defaultValue: '' });
        setValue('query', currentQuery);
        resetField('ecs_mapping', { defaultValue: {} });
        resetField('timeout', { defaultValue: QUERY_TIMEOUT.DEFAULT });
        boundSqlRef.current = null;
      }
    },
    [getValues, resetField, setValue]
  );

  const handleToggle = useCallback((isOpen: any) => {
    const newState = isOpen ? 'open' : 'closed';
    setAdvancedContentState(newState);
  }, []);

  const ecsFieldProps = useMemo(
    () => ({
      isDisabled: !permissions.writeLiveQueries,
    }),
    [permissions.writeLiveQueries]
  );

  const isAdvancedToggleHidden = useMemo(
    () =>
      !(
        permissions.writeLiveQueries ||
        (permissions.runSavedQueries && permissions.readSavedQueries)
      ),
    [permissions.readSavedQueries, permissions.runSavedQueries, permissions.writeLiveQueries]
  );
  const canPickSavedQuery = useMemo(
    () => !!permissions.readSavedQueries && canRunStoredQueries(permissions),
    [permissions]
  );

  const commands = useMemo(
    () =>
      handleSubmitForm
        ? [
            {
              name: 'submitOnCmdEnter',
              exec: handleSubmitForm,
            },
          ]
        : [],
    [handleSubmitForm]
  );

  return (
    <>
      {canPickSavedQuery && <SavedQueriesDropdown onChange={handleSavedQueryChange} />}

      <EuiFormRow
        isInvalid={!!error?.message}
        error={error?.message}
        fullWidth
        isDisabled={!permissions.writeLiveQueries || disabled}
      >
        {!permissions.writeLiveQueries || disabled ? (
          <EuiCodeBlock
            css={euiCodeBlockCss}
            language="sql"
            fontSize="m"
            paddingSize="m"
            transparentBackground={!value.length}
          >
            {value}
          </EuiCodeBlock>
        ) : (
          <OsqueryEditor defaultValue={value} onChange={handleEditorChange} commands={commands} />
        )}
      </EuiFormRow>

      <EuiSpacer size="m" />

      {!isAdvancedToggleHidden && (
        <EuiAccordion
          css={euiAccordionCss}
          id="advanced"
          forceState={advancedContentState}
          onToggle={handleToggle}
          buttonContent="Advanced"
          data-test-subj="advanced-accordion-content"
        >
          <EuiSpacer size="xs" />
          <TimeoutField />
          <EuiSpacer size="s" />
          <ECSMappingEditorField euiFieldProps={ecsFieldProps} />
        </EuiAccordion>
      )}
    </>
  );
};

const LiveQueryQueryField = React.memo(LiveQueryQueryFieldComponent);

// eslint-disable-next-line import/no-default-export
export { LiveQueryQueryField as default };
