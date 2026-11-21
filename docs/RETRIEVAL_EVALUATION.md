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
## Issue-to-file ranking

`npm run --silent issues:map -- REPO_ID ISSUE_NUMBER --limit 5` reads a cached issue and ranks files in the repository's ingested revision. Find the numeric repository ID in the issue refresh API response or in the `repos` table. The repository needs both the source snapshot and a cached issue. Previously open issues work as well.

Output includes path, indexed revision, total score, per-signal scores, retrieval evidence lines, graph hops, and matching ancestor commits. Keyword mode prioritizes camelCase identifiers from the title and uses bounded title/body terms for broader matches. `--semantic` instead uses local Ollama embeddings. Run `npm run embed -- REPO_ID` with the configured Ollama model before testing that option. Both modes return one result per file and exclude reference and generated files.

The ranker also reads up to 24 file references from the title and the first 8,000 characters of the body. It checks repository-relative paths and unambiguous filenames against the indexed inventory. It accepts same-repository GitHub blob links with a full commit SHA or the stored default branch, nearby directory qualifiers such as `index.d.ts within src/types`, and matching Markdown paths for HTML links when the repository name equals the public documentation hostname. A match enters retrieval ahead of text-only candidates and is exposed as `pathReference`. The separate `evidence` field contains indexed line ranges when retrieval found a passage. URL anchors and issue-supplied line numbers are path hints only. Existing snapshots can use file references immediately. Re-ingest to populate new module-resolution edges.

The score weights are 0.7 for retrieval, 0.2 for graph proximity and 0.1 for Git history. Keyword retrieval uses file order with score `1/(1 + zeroBasedRank/4)`. Semantic retrieval gives matched paths a score of 1 and uses positive cosine similarity for other results. Graph evidence follows both directions of persisted symbol edges from the top three retrieved files, with at most 120 files per hop and up to two hops. The graph component is the inverse of that distance. To enable history, pass `--checkout /path/to/repo`. It searches up to 12 non-merge ancestor commits matching title terms and scores each changed file by `min(count/3, 1)`. Root commits are skipped. A shallow checkout can miss earlier matches. With no checkout, history scores are zero.

To reproduce the nine-case benchmark, prepare the [disposable pgvector database](DEVELOPMENT_PROGRESS.md#reproducing-tests) and configure GitHub MCP. Run:

```sh
npm run --silent issues:map-evaluate > /tmp/codecompass-mapping.json
```

The runner validates the pinned issue text and PR evidence, ingests each reviewed PR's base commit through the normal worker pipeline, evaluates the top five paths, and removes the temporary repository. The changed-file reference uses paths present in the base inventory, including the old path of renamed files. The report lists added or unavailable paths and each case's Recall@5, reciprocal rank at 5, and Precision@5. The aggregate averages across cases with at least one eligible path.

To compare Git history, pass `--history-root /path/to/checkouts`, with a Git repository at `OWNER/REPO` under that directory containing each reviewed base commit. The report compares keyword-only, keyword plus graph, and keyword plus graph plus history. This benchmark uses the issue text and labels fetched during review. Details edited after the fix can affect results.

| Method | Recall@5 | MRR@5 | Precision@5 | Cases with a hit |
| --- | ---: | ---: | ---: | ---: |
| Baseline keyword retrieval | 0.275 | 0.356 | 0.178 | 5 of 9 |
| Baseline keyword + graph | 0.275 | 0.370 | 0.178 | 5 of 9 |
| Baseline keyword + graph + Git history | 0.275 | 0.370 | 0.178 | 5 of 9 |
| Updated keyword retrieval with path references | 0.314 | 0.578 | 0.222 | 7 of 9 |
| Updated keyword + graph | 0.314 | 0.593 | 0.222 | 7 of 9 |

The November 20, 2026 baseline used real base snapshots and shallow Git fetches with depth 60 for the history comparison. Graph proximity moved a relevant file earlier in one case. History produced commit evidence with the same aggregate top-five metrics. Both Express documentation cases and the Preact memoized error-recovery case missed their changed paths. This set guided ranking development, so use it as a development benchmark. Independent evaluation and live semantic relevance remain open.

The November 21 rerun used the same nine pre-fix snapshots. The qualified filename put `jsx-runtime/src/index.d.ts` first for the declaration issue. The public guide URL put `en/guide/writing-middleware.md` first for the redirect issue. The Preact error-recovery case and Express API documentation case still missed. For the latter, the linked overview pages ranked ahead of the changed method-specific files. [Preact declaration issue](https://github.com/preactjs/preact/issues/4980), [Express guide issue](https://github.com/expressjs/expressjs.com/issues/2140), [Express API documentation issue](https://github.com/expressjs/expressjs.com/issues/2038)

## Independent golden dataset

The [golden dataset](../golden-dataset.json) contains nine manually reviewed issue/fix pairs across p-limit, p-map, accepts and node-glob. Each record pins a closed issue's title, body and sorted labels by hash and records the merged PR's base and head commits. Empty and absent issue bodies compare equivalently because GitHub REST and MCP represent title-only issues differently. The expected paths identify the primary source, declaration or documentation changes seen in the fix. Tests and snapshots that only verify the fix are omitted. This set was selected without ranking results.

Set up the [disposable PostgreSQL/pgvector database](DEVELOPMENT_PROGRESS.md#reproducing-tests) and configure GitHub MCP. The runner uses the production ingestion pipeline, checks that each expected path belongs to the pre-fix side of the PR, scores the production ranker at the base revision, and removes each temporary repository when its case finishes.

```sh
npm run --silent eval -- --k 5 > /tmp/codecompass-golden.json
```

Recall@K divides retrieved relevant files by all reviewed targets. Precision@K divides retrieved relevant files by K, even when fewer files are returned. MRR@K averages the reciprocal position of the first relevant result and assigns zero to misses. The report averages the metrics across cases, records the dataset hash and score weights, and lists expected paths omitted from the ingested inventory. Those paths count as misses. Keyword-only results and keyword plus graph results use the same reviewed targets. The previous development benchmark remains available through `issues:map-evaluate`.

Use `--dataset FILE` to evaluate a reviewed subset or a new dataset, and `--history-root DIR` to compare Git history from checkouts arranged as `OWNER/REPO`. Add `--explain` with local Ollama running to collect production explanations, their evidence and citations, per-case source and cited-source recall, and answered, abstained and error counts. Explanations use the production context limit. Explanation recall averages completed cases, including abstentions. It measures which reviewed files were supplied and cited as source excerpts. Inspect the attached claims and evidence to assess factual support.

| November 21, 2026 run | Recall@5 | MRR@5 | Precision@5 | Cases with a hit |
| --- | ---: | ---: | ---: | ---: |
| Keyword retrieval | 0.889 | 0.498 | 0.267 | 9 of 9 |
| Keyword + graph | 0.833 | 0.485 | 0.244 | 8 of 9 |

Graph proximity moved the iterable concurrency fix's runtime file from fifth to third. In the node-glob typo case it displaced the README from fourth to outside the top five, leaving both targets outside the cutoff. All reviewed files were present in the indexed inventories. These results cover this small dataset. [p-map concurrency issue](https://github.com/sindresorhus/p-map/issues/76), [node-glob typo issue](https://github.com/isaacs/node-glob/issues/623)

An optional smoke run with local `qwen2.5-coder:7b` produced cited explanations for two cases. Mean source recall was 0.750 and mean cited-source recall was 0.500. The node-glob case supplied one of its two reviewed files and cited neither. [p-limit scheduling issue](https://github.com/sindresorhus/p-limit/issues/22), [node-glob typo issue](https://github.com/isaacs/node-glob/issues/623)
