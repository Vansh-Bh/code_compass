# Retrieval relevance check

Checked 2026-11-15 using existing indexed data for local repository ID 19 and local Ollama. The observed snapshot was `e63bcbf611f480662f64d0f9dcd4b9b0b66c7e0f`. No chunks, embeddings or application database records were changed. This is a three-question inspection, not the Phase 12 issue-ranking benchmark.

## Policy under test

Default **project** scope excludes recognizable reference/generated material before candidate ranking: research/archive captures under docs, external/fixture directories, GitHub prompt examples, license/notice files, generated directories/suffixes and explicit generated markers. Project documentation and test code remain eligible. Classification is heuristic, exposed as each result's `corpus`; `--all` includes excluded categories.

Within the ranked candidate pool, overlapping same-file passages covering at least 60% of the shorter range and identical same-file passages are suppressed. At most two distinct passages/file are returned. The higher-ranked passage wins; equal-score ties prefer symbol evidence. Original scores, content, revision and line ranges are preserved. The pool is bounded to 20 times the requested limit, capped at 500 candidates; search may return fewer results after filtering/diversification.

`--raw` selects all categories, disables diversification and retains the original score/path/line/type/id ordering. This is the pre-policy baseline. Neither keyword nor semantic scores are calibrated probabilities, and overlap@10 is not accuracy.

## Real-repository observations

| Question | Before: raw semantic top five | After: project semantic top five | Assessment |
| --- | --- | --- | --- |
| How does a user sign in? | Three windows from `docs/research/kanjikana-sitemap.xml`, then Vocabulary/Kanji game validators | Game validators, attachment signing helpers and bug-report documentation; no archived-page result | Reference noise removed, but results still do not establish a user sign-in implementation. This remains an unsupported question in this check. |
| How are bug report attachments stored? | Two overlapping `attachments.ts` passages, config, attachment-repair script and Tally code | One `attachments.ts` passage, config, attachment-repair script, Tally code and route documentation | Top attachment-storage evidence preserved; duplicate overlap removed and distinct evidence admitted. |
| How is text translated? | Translator property test, two overlapping `translationAPI.ts` passages, TranslatorPage and types | Translator property test, one `translationAPI.ts` passage, TranslatorPage, types and TranslatorOutput | Overlap removed; relevant implementation evidence remains alongside tests. |

Source inspection verified that `shared/infra/server/bugReports/attachments.ts:81` uploads bytes to a storage bucket and inserts attachment metadata; `features/Translator/services/translationAPI.ts:92` defines the translation request path including validation/cache handling. The sign-in match `widgets/TrainingGame/adapters/VocabularyAdapter.ts:41` validates a quiz answer, not authentication. No application architecture is inferred from similarity alone.

The sign-in archive scores (~0.656, 0.643, 0.640) were excluded by corpus policy; the next application result (~0.637) is still a false positive. The attachment top score (~0.740) and translation-service score (~0.733) were unchanged. These observations show corpus hygiene and diversity, not a general relevance improvement guarantee.

## Reproduce

Use the appropriate repository ID for your database; the following assumes the same retained snapshot and completed embeddings:

```sh
npm run search:compare -- 19 "how does a user sign in" --raw
npm run search:compare -- 19 "how does a user sign in"
npm run search:compare -- 19 "how are bug report attachments stored" --raw
npm run search:compare -- 19 "how are bug report attachments stored"
npm run search:compare -- 19 "how is text translated" --raw
npm run search:compare -- 19 "how is text translated"
```

No migration, re-ingestion or re-embedding is needed for the policy change. Corpus filtering is computed from current paths/classification and chunk headers at query time. Indexing still stores all retained chunks so raw access remains available.

## Automated regression coverage and limits

Unit tests cover policy categories, conservative preservation of application `src/research` files, CLI modes, overlap/identical-text suppression and per-file limits. PostgreSQL integration checks the same category rules against JS, excluded/missing-vector coverage, raw access, deterministic evidence and repo/profile isolation using production functions.

Later work should evaluate more known questions, improve identifiers/path context, assess hybrid retrieval and unsupported-query handling, and consider better ingestion classification for downloaded/generated files. No universal cosine cutoff or fabricated answer is introduced in this milestone. Original source data and vectors remain available for those comparisons.
