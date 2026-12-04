# Nightshift stack bring-up report

The Nightshift development stack came up successfully in the River sandbox. Serverless observability Elasticsearch, EIS, Kibana, and the Nightshift connector initialized. An independent request to `/internal/nightshift/investigations/availability` returned `{"available":true}`.

The supplied `/tmp/stack-up.sh` recorded these step results (137 seconds total):

```text
STEP OK   river proxy                   0s
STEP OK   stop default services         0s
STEP OK   elasticsearch                46s
STEP OK   eis                           4s
STEP OK   write config                  8s
STEP OK   kibana                       50s
STEP OK   connector                    28s
STEP OK   availability                  1s
```

This run checked stack readiness only. It did not test Nightshift product behavior or investigation workflows. No issues were found. Old `nightshift-e2e/*` branches deleted: **0**; the only matching branch was less than three days old.
