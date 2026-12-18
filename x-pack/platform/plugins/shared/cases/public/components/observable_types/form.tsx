/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Form, useForm } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { EuiSpacer, EuiTitle } from '@elastic/eui';
import { v4 as uuidv4 } from 'uuid';

import { schema } from './schema';
import { FormFields } from './form_fields';
import { ObservableTypePathsTable } from './observable_type_paths_table';
import type { ObservableTypePath } from '../../../common/observables/default_observable_types';
import * as i18n from './translations';
import type { ObservableTypeFormValue } from './observable_type_rows';
import type { FormState } from '../configure_cases/flyout';

export interface ObservableTypesFormProps {
  onChange: (state: FormState<ObservableTypeFormValue>) => void;
  initialValue: ObservableTypeFormValue | null;
  /** Hides the match pattern and the fields. An owner without auto-extraction has no use for them. */
  showValuePattern?: boolean;
}

const FormComponent: React.FC<ObservableTypesFormProps> = ({
  onChange,
  initialValue,
  showValuePattern = true,
}) => {
  const defaultValue = useMemo(() => ({ key: uuidv4(), label: '' }), []);
  const typeKey = (initialValue ?? defaultValue).key;

  const { form } = useForm({
    defaultValue: initialValue || defaultValue,
    options: { stripEmptyFields: false },
    schema,
  });

  const { submit, isValid, isSubmitting } = form;
  const [paths, setPaths] = useState<ObservableTypePath[]>(initialValue?.paths ?? []);

  const onChangePaths = useCallback((_typeKey: string, nextPaths: ObservableTypePath[]) => {
    setPaths(nextPaths);
  }, []);

  // The paths table keeps its own state, so the submit adds the fields to the form data.
  const submitWithPaths: typeof submit = useCallback(
    async (event) => {
      const result = await submit(event);
      return showValuePattern ? { ...result, data: { ...result.data, paths } } : result;
    },
    [paths, showValuePattern, submit]
  );

  useEffect(() => {
    if (onChange) {
      onChange({ isValid, submit: submitWithPaths });
    }
  }, [onChange, isValid, submitWithPaths]);

  return (
    <Form form={form} data-test-subj="observable-types-form">
      <FormFields isSubmitting={isSubmitting} showValuePattern={showValuePattern} />
      {showValuePattern && (
        <>
          <EuiSpacer size="l" />
          <div data-test-subj="observable-types-form-paths">
            <EuiTitle size="xxs">
              <h4>{i18n.EXTRACTED_FROM_COLUMN}</h4>
            </EuiTitle>
            <EuiSpacer size="s" />
            <ObservableTypePathsTable
              typeKey={typeKey}
              paths={paths}
              disabled={isSubmitting}
              onChange={onChangePaths}
            />
          </div>
        </>
      )}
    </Form>
  );
};

FormComponent.displayName = 'ObservableTypesForm ';

export const ObservableTypesForm = React.memo(FormComponent);
