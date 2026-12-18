# Mock encryption key

This folder holds a fake credential encryption key for Scout tests of Streams. It protects nothing and is not a secret.

The key file is 32 ASCII bytes (the AES-256 length that Kibana requires). It lets a test Kibana seal the credentials of a recorded unit, so the unit can be stored. Never use this key outside Scout.

`current-kid` is the file name that Kibana requires. It holds the id of the key to seal with, here `mock-key-id`. The key file name ends with the same id: `streams-encryption-key.mock-key-id`.
