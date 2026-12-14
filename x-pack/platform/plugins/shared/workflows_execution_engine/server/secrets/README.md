# Secrets in workflow runs

How a run uses a secret, and where its value can and cannot be seen.

## Rules

- Where and how a workflow may use a secret is in the
  [rules of `@kbn/workflows-yaml`](../../../../../../../src/platform/packages/shared/kbn-workflows-yaml/common/validation/secrets/README.md),
  which the editor and the save check too. A run checks them on its YAML before any step runs, and
  a broken one fails the run. A secret is only used as it is, so basic auth built in the template
  is not possible: store the whole encoded credential as the secret.
- All the secrets of a workflow are read when each task run starts, at most 100 different names. A
  missing or unreadable one, or a name that cannot be a secret's, fails the run before any step,
  naming every problem. Workflows shared across all spaces refuse secrets, because each secret
  belongs to one space.
- A debug run refuses secrets for now: a breakpoint can replace the input of a step, which holds
  masks, and the step must not run with them.
- The real value exists in one place: the input of the request, built in memory. Everything the run
  stores or logs holds the mask `[secrets.name]` instead.

## What is removed

Every value of the run is removed, by value and not by where it came from, from:

| Place | How |
| --- | --- |
| Step input, output | `StepExecutionRuntime` |
| Step error, step `state`, execution error, cancellation reason, execution output | `WorkflowExecutionState` |
| Log events (index and console) | `WorkflowEventLogger` |

The forms found are listed in `secret_forms.ts`: raw, other Unicode normal forms, URL, form data,
base64 (three alignments, URL-safe), hex, JSON, HTML and XML text, and a number written as one.
Matching ignores case.

Byte arrays (`Uint8Array` / `Buffer`, such as from `base64_decode_bytes`) are checked through their
UTF-8 and base64 views and fail the step if a secret matches, rather than being masked in place.
Any other value that cannot be checked (a class instance, another binary view, a structure that
refers to itself) fails the step, and a log event that cannot be checked is dropped.

`secret_leaks.test.ts` runs whole workflows against a service that sends the value back in every
form, in the output, in a failure and in a thrown error, and looks for the value in everything the
run stored, logged or published.

Because masking is by value, a literal in the YAML or a field of a response that equals a secret is
masked too. When two secrets have the same value, the mask names only the first, so that nobody can
tell that they are equal.

## Known limits, to discuss with product

Each of the transformations in (1) is checked by the last group of `secret_leaks.test.ts`, which
fails when the scrubber starts to find one.

1. **A service that changes the value.** Not found: a hash, the value reversed, a part of it, split
   across fields, with a character added, as HTML numeric entities, in hex with separators, encoded
   twice, or compressed / non-UTF-8 binary encodings inside a byte array. A key with several lines
   is found whole, but not one line of it, or indented. Finding a part or a line needs window
   matching, which was left out to stay simple.
2. **Anything that leaves through the request itself.** An editor can send a secret to any URL the
   server reaches, including a Kibana API that stores it, or to a service that returns it changed
   (1). Any workflow editor of a space can use every secret of the space. Who may use which secret
   is open.
3. **Records made outside the engine.** The Actions plugin stores connector execution errors in both
   its own event log (#21063, `.kibana-event-log-ds`) and the Kibana log before the engine sees them,
   and an error can repeat the URL or the message of an error response. APM records the URL of
   outgoing requests, with its query string. Keep a secret in a header or the body, not in the URL;
   a service that repeats the value in an error response still puts it in those logs, wherever the
   secret was sent.
4. **What a value reveals without being shown.** The length of a response, its status, or how long it
   takes can tell something about a secret that was sent. Nothing hides that.
5. **Forms shorter than the minimum length of a secret** are not searched, because they would match
   unrelated text.
