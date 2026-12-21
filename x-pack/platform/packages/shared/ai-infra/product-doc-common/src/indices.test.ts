/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defaultInferenceEndpoints } from '@kbn/inference-common';
import { getProductDocIndexName } from './indices';

const INJECTED_ID = `${defaultInferenceEndpoints.MULTILINGUAL_E5_SMALL},.kibana_8.19.0_001`;

describe('getProductDocIndexName', () => {
  it('omits the suffix when no inference id is provided', () => {
    expect(getProductDocIndexName('kibana')).toBe('.kibana_ai_product_doc_kibana');
  });

  it('omits the suffix for the implied default ELSER id', () => {
    expect(getProductDocIndexName('kibana', defaultInferenceEndpoints.ELSER)).toBe(
      '.kibana_ai_product_doc_kibana'
    );
  });

  it('appends a valid non-ELSER id', () => {
    const id = defaultInferenceEndpoints.MULTILINGUAL_E5_SMALL;
    expect(getProductDocIndexName('kibana', id)).toBe(`.kibana_ai_product_doc_kibana-${id}`);
  });

  it('throws instead of building a multi-index name from an invalid id', () => {
    expect(() => getProductDocIndexName('kibana', INJECTED_ID)).toThrow('inferenceId must be');
    expect(() =>
      getProductDocIndexName('kibana', `${defaultInferenceEndpoints.MULTILINGUAL_E5_SMALL}*`)
    ).toThrow('inferenceId must be');
  });

  it('throws for a malformed ELSER-like id instead of resolving to the default index', () => {
    expect(() =>
      getProductDocIndexName('kibana', `${defaultInferenceEndpoints.ELSER},.kibana_8.19.0_001`)
    ).toThrow('inferenceId must be');
    expect(() => getProductDocIndexName('kibana', `${defaultInferenceEndpoints.ELSER}*`)).toThrow(
      'inferenceId must be'
    );
  });
});
