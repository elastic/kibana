/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { expectParseError, expectParseSuccess } from '@kbn/zod-helpers/v4';
import { validateTailSamplingRoute } from './validate_tail_sampling';
import { saveTailSamplingRoute } from './save_tail_sampling';
import { clearTailSamplingRoute } from './clear_tail_sampling';
import { MAX_TAIL_SAMPLING_POLICY_NAME_LENGTH } from './types';

const keepErrors = {
  name: 'keep-errors',
  type: 'status_code',
  status_code: { status_codes: ['ERROR'] },
};
const settings = (policies: unknown[]) => ({
  processor: 'tail_sampling',
  config: { policies },
});

describe('validateTailSamplingRoute params', () => {
  it('accepts a policy and keeps its type block', () => {
    const result = validateTailSamplingRoute.params!.safeParse({
      body: settings([keepErrors]),
    });
    expectParseSuccess(result);
    expect(result.data?.body.config.policies[0]).toEqual(keepErrors);
  });

  it('accepts an empty list, so the handler can report it as a diagnostic', () => {
    expectParseSuccess(validateTailSamplingRoute.params!.safeParse({ body: settings([]) }));
  });

  it('rejects an unknown processor', () => {
    expectParseError(
      validateTailSamplingRoute.params!.safeParse({
        body: { processor: 'adaptive_tail_sampling', config: { policies: [keepErrors] } },
      })
    );
  });

  it('rejects a body without a processor', () => {
    expectParseError(
      validateTailSamplingRoute.params!.safeParse({ body: { config: { policies: [keepErrors] } } })
    );
  });

  it('rejects a policy without a type', () => {
    expectParseError(
      validateTailSamplingRoute.params!.safeParse({ body: settings([{ name: 'no-type' }]) })
    );
  });

  it('rejects an empty name', () => {
    expectParseError(
      validateTailSamplingRoute.params!.safeParse({
        body: settings([{ ...keepErrors, name: '' }]),
      })
    );
  });

  it('rejects a name over the length limit', () => {
    expectParseError(
      validateTailSamplingRoute.params!.safeParse({
        body: settings([
          { ...keepErrors, name: 'x'.repeat(MAX_TAIL_SAMPLING_POLICY_NAME_LENGTH + 1) },
        ]),
      })
    );
  });

  it('does not limit the number of policies', () => {
    const policies = Array.from({ length: 101 }, (_, i) => ({
      ...keepErrors,
      name: `p-${i}`,
    }));
    expectParseSuccess(validateTailSamplingRoute.params!.safeParse({ body: settings(policies) }));
  });

  it('rejects a processor setting other than policies', () => {
    expectParseError(
      validateTailSamplingRoute.params!.safeParse({
        body: {
          processor: 'tail_sampling',
          config: { policies: [keepErrors], decision_wait: '10s' },
        },
      })
    );
  });
});

describe('saveTailSamplingRoute params', () => {
  it('rejects a processor setting other than policies', () => {
    expectParseError(
      saveTailSamplingRoute.params!.safeParse({
        body: {
          processor: 'tail_sampling',
          config: { policies: [keepErrors], decision_wait: '10s' },
        },
      })
    );
  });

  it('accepts a config without a version, for the first save', () => {
    expectParseSuccess(saveTailSamplingRoute.params!.safeParse({ body: settings([keepErrors]) }));
  });

  it('accepts the version of the stored document', () => {
    expectParseSuccess(
      saveTailSamplingRoute.params!.safeParse({
        body: { ...settings([keepErrors]), version: 'WzEsMV0=' },
      })
    );
  });

  it('rejects an empty version, which would skip the concurrent-edit check', () => {
    expectParseError(
      saveTailSamplingRoute.params!.safeParse({
        body: { ...settings([keepErrors]), version: '' },
      })
    );
  });

  it('rejects a version over the length limit', () => {
    expectParseError(
      saveTailSamplingRoute.params!.safeParse({
        body: { ...settings([keepErrors]), version: 'v'.repeat(257) },
      })
    );
  });
});

describe('clearTailSamplingRoute params', () => {
  it('accepts no version', () => {
    expectParseSuccess(clearTailSamplingRoute.params!.safeParse({ query: {} }));
  });

  it('accepts the version of the stored document', () => {
    expectParseSuccess(
      clearTailSamplingRoute.params!.safeParse({ query: { version: 'WzEsMV0=' } })
    );
  });

  it('rejects an empty version, which would skip the concurrent-edit check', () => {
    expectParseError(clearTailSamplingRoute.params!.safeParse({ query: { version: '' } }));
  });
});
