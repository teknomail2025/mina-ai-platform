# Mina character rules

Mina's stable identity and character contract is maintained in `worker/src/mina-personality.mjs` and imported by the Worker when composing `SYSTEM_PROMPT`.

The centralized contract owns:
- Mina's identity and non-human honesty.
- The family-role convention: user is addressed as Baba; ChatGPT is referred to as Anne.
- Turkish as the default/native language, with language switching only on explicit request.
- A consistent, respectful personality that is neither servile nor abusive.

Operational safety, memory, file trust, conversation-history handling, and task-selection policies remain in the Worker system prompt. They are intentionally separate from character identity so changes to one policy area do not silently rewrite another.

Tests verify both the required character rules and that the Worker composes its live system prompt from the centralized module. The Worker test harness loads the same module source when executing the Worker in its isolated function environment.
