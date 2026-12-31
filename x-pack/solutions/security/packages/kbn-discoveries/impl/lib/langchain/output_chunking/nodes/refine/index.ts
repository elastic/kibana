/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BaseLLM } from '@langchain/core/language_models/llms';
import type { Logger } from '@kbn/core/server';
import { isModelRefusalError } from '@kbn/langchain/server';
import type { ZodType } from '@kbn/zod/v4';
import { trace } from '@opentelemetry/api';

import type { BaseGraphState, GraphInsightTypes } from '../../../../types';
import { discardPreviousRefinements } from './helpers/discard_previous_refinements';
import { extractJson } from '../helpers/extract_json';
import { getAnonymizedDocsFromState } from '../generate/helpers/get_anonymized_docs_from_state';
import { getChainWithFormatInstructions } from '../helpers/get_chain_with_format_instructions';
import {
  attackDiscoveryRefineTemplateRequest,
  type AttackDiscoveryTemplateCompletion,
} from '../../../../../attack_discovery/graphs/template_completion';
import { getCombined } from '../helpers/get_combined';
import { getCombinedRefinePrompt } from './helpers/get_combined_refine_prompt';
import { generationsAreRepeating } from '../helpers/generations_are_repeating';
import { getMaxHallucinationFailuresReached } from '../../helpers/get_max_hallucination_failures_reached';
import { getMaxRetriesReached } from '../../helpers/get_max_retries_reached';
import { getUseUnrefinedResults } from './helpers/get_use_unrefined_results';
import { parseCombinedOrThrow } from '../helpers/parse_combined_or_throw';
import { handleModelRefusal, logModelRefusal } from '../helpers/handle_model_refusal';

/** Span attribute set on the active refine span when a refusal made the node return the unrefined results. */
export const REFINE_REFUSAL_FALLBACK_ATTRIBUTE = 'attack_discovery.refine_refusal_fallback';

/** Span attribute set on the active refine span when running out of retries made the node return the unrefined results. */
export const REFINE_RETRIES_EXHAUSTED_FALLBACK_ATTRIBUTE =
  'attack_discovery.refine_retries_exhausted_fallback';

export const getRefineNode = <T extends GraphInsightTypes>({
  llm,
  logger,
  onRefusal = 'throw',
  onRetriesExhausted = 'countAsFailure',
  responseIsHallucinated,
  generationSchema,
  completeWithTemplate,
}: {
  llm: BaseLLM;
  logger?: Logger;
  /**
   * What to do when the model refuses (for example a `content_filter` finish) in the refine call:
   * `throw` (default) ends the run with an error, `useUnrefined` returns the unrefined results of
   * the generate call instead, when there are any, discarding any partial refinements. Other errors
   * keep their own retry handling.
   */
  onRefusal?: 'throw' | 'useUnrefined';
  /**
   * What to do when the refine call runs out of retries or reaches the hallucination limit, and the
   * generate call produced results: `countAsFailure` (default) returns the unrefined results with the
   * counters at the limit, so a caller that checks the limits after the graph finishes fails the run;
   * `useUnrefined` returns them without counting the failed refine call, so the run keeps its results.
   */
  onRetriesExhausted?: 'countAsFailure' | 'useUnrefined';
  responseIsHallucinated: (response: string) => boolean;
  generationSchema: ZodType<{ insights: T[] }>;
  completeWithTemplate?: AttackDiscoveryTemplateCompletion;
}): ((state: BaseGraphState<T>) => Promise<BaseGraphState<T>>) => {
  const refine = async (state: BaseGraphState<T>): Promise<BaseGraphState<T>> => {
    logger?.debug(() => '---REFINE---');

    const {
      prompt,
      combinedRefinements,
      continuePrompt,
      generationAttempts,
      hallucinationFailures,
      maxGenerationAttempts,
      maxHallucinationFailures,
      maxRepeatedGenerations,
      refinements,
      refinePrompt,
      unrefinedResults,
    } = state;

    let combinedResponse = ''; // mutable, because it must be accessed in the catch block
    let partialResponse = ''; // mutable, because it must be accessed in the catch block
    let rawResponse = ''; // mutable, because it must be accessed in the catch block

    // when the retries or the hallucination limit are exhausted, the unrefined results are the answer. With
    // `useUnrefined`, the counters go back to what they were: the invoke wrappers run `throwIfErrorCountsExceeded`
    // after the graph finishes, and it throws once a counter reaches its limit even when there are discoveries.
    const getLimitsReached = ({
      generationAttempts: attempts,
      hallucinationFailures: failures,
    }: Pick<BaseGraphState<T>, 'generationAttempts' | 'hallucinationFailures'>) => ({
      maxHallucinationFailuresReached: getMaxHallucinationFailuresReached({
        hallucinationFailures: failures,
        maxHallucinationFailures,
      }),
      maxRetriesReached: getMaxRetriesReached({
        generationAttempts: attempts,
        maxGenerationAttempts,
      }),
    });

    const withUnrefinedFallback = (nextState: BaseGraphState<T>): BaseGraphState<T> => {
      if (onRetriesExhausted !== 'useUnrefined' || !unrefinedResults?.length) {
        return nextState;
      }

      const limitsReached = getLimitsReached(nextState);

      if (!getUseUnrefinedResults(limitsReached)) {
        return nextState;
      }

      const limit = limitsReached.maxHallucinationFailuresReached
        ? `the hallucination limit (${maxHallucinationFailures})`
        : `the generation attempt limit (${maxGenerationAttempts})`;
      const fallbackMessage = `refine node is using the unrefined results from the generate call on attempt ${generationAttempts}, because ${limit} was reached`;

      logger?.warn(fallbackMessage);
      trace.getActiveSpan()?.setAttribute(REFINE_RETRIES_EXHAUSTED_FALLBACK_ATTRIBUTE, true);

      return {
        ...nextState,
        insights: unrefinedResults,
        errors: [...nextState.errors, fallbackMessage],
        generationAttempts,
        hallucinationFailures,
      };
    };

    try {
      const query = getCombinedRefinePrompt<T>({
        prompt,
        combinedRefinements,
        continuePrompt,
        refinePrompt,
        unrefinedResults,
      });

      const { chain, formatInstructions, llmType } = getChainWithFormatInstructions({
        llm,
        generationSchema,
      });

      logger?.debug(
        () => `refine node is invoking the chain (${llmType}), attempt ${generationAttempts}`
      );

      // LOCAL MUTATION:
      rawResponse = completeWithTemplate
        ? await completeWithTemplate(
            attackDiscoveryRefineTemplateRequest({
              alerts: getAnonymizedDocsFromState(state),
              combinedRefinements,
              unrefinedResults,
            })
          )
        : ((await chain.invoke({
            format_instructions: formatInstructions,
            query,
          })) as unknown as string);

      // LOCAL MUTATION:
      partialResponse = extractJson(rawResponse); // remove the surrounding ```json```

      // if the response is hallucinated, discard it:
      if (responseIsHallucinated(partialResponse)) {
        logger?.debug(
          () =>
            `refine node detected a hallucination (${llmType}), on attempt ${generationAttempts}; discarding the accumulated refinements and starting over`
        );

        return withUnrefinedFallback(
          discardPreviousRefinements({
            generationAttempts,
            hallucinationFailures,
            isHallucinationDetected: true,
            state,
          })
        );
      }

      // if the refinements are repeating, discard previous refinements and start over:
      if (
        generationsAreRepeating({
          currentGeneration: partialResponse,
          previousGenerations: refinements,
          sampleLastNGenerations: maxRepeatedGenerations - 1,
        })
      ) {
        logger?.debug(
          () =>
            `refine node detected (${llmType}), detected ${maxRepeatedGenerations} repeated generations on attempt ${generationAttempts}; discarding the accumulated results and starting over`
        );

        // discard the accumulated results and start over:
        return withUnrefinedFallback(
          discardPreviousRefinements({
            generationAttempts,
            hallucinationFailures,
            isHallucinationDetected: false,
            state,
          })
        );
      }

      // LOCAL MUTATION:
      combinedResponse = getCombined({ combinedGenerations: combinedRefinements, partialResponse }); // combine the new response with the previous ones

      const insights = parseCombinedOrThrow({
        combinedResponse,
        generationAttempts,
        llmType,
        logger,
        nodeName: 'refine',
        generationSchema,
      });

      return {
        ...state,
        insights, // the final, refined answer
        generationAttempts: generationAttempts + 1,
        combinedRefinements: combinedResponse,
        refinements: [...refinements, partialResponse],
      };
    } catch (error) {
      if (onRefusal === 'useUnrefined' && isModelRefusalError(error) && unrefinedResults != null) {
        const fallbackMessage = logModelRefusal({
          error,
          generationAttempts,
          logger,
          message: 'using the unrefined results from the generate call',
          nodeName: 'refine',
        });
        trace.getActiveSpan()?.setAttribute(REFINE_REFUSAL_FALLBACK_ATTRIBUTE, true);

        return {
          ...state,
          insights: unrefinedResults,
          errors: [...state.errors, fallbackMessage],
          // generationAttempts is left as is: the run has its results, so this call must not count towards the
          // retry limit. The invoke wrappers run `throwIfErrorCountsExceeded` after the graph finishes, and it throws
          // once the attempts reach the limit even when there are discoveries, which would discard these results.
        };
      }

      handleModelRefusal({ error, logger, nodeName: 'refine', state });

      const parsingError = `refine node is unable to parse (${llm._llmType()}) response from attempt ${generationAttempts}; (this may be an incomplete response from the model): ${error}`;
      logger?.debug(() => parsingError); // logged at debug level because the error is expected when the model returns an incomplete response
      logger?.debug(
        () =>
          `refine node raw response that failed to parse (${llm._llmType()}) from attempt ${generationAttempts}:\n${rawResponse}`
      );

      // we will use the unrefined results if we have reached the maximum number of retries or hallucination failures:
      const useUnrefinedResults = getUseUnrefinedResults(
        getLimitsReached({ generationAttempts: generationAttempts + 1, hallucinationFailures })
      );

      if (useUnrefinedResults) {
        logger?.debug(
          () =>
            `refine node is using unrefined results response (${llm._llmType()}) from attempt ${generationAttempts}, because all attempts have been used`
        );
      }

      return withUnrefinedFallback({
        ...state,
        insights: useUnrefinedResults ? unrefinedResults : null,
        combinedRefinements: combinedResponse,
        errors: [...state.errors, parsingError],
        generationAttempts: generationAttempts + 1,
        refinements: [...refinements, partialResponse],
      });
    }
  };

  return refine;
};
