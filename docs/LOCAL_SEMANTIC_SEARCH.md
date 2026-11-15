# Local semantic search (no paid API)

Keyword search remains available without Ollama. Semantic search runs only against a local Ollama origin and uses PostgreSQL's pgvector extension. No API key is needed. Your machine supplies CPU/RAM and stores the downloaded model and vectors. There is no cloud fallback.

## One-time setup

1. Install [Ollama](https://ollama.com/download) for your operating system and start it. On Linux, if it isn't already running as a service, run `ollama serve` in a terminal.
2. In another terminal download the embedding model:

   ```sh
   ollama pull nomic-embed-text
   ```

3. Stop the worker, then run this from your project terminal:

   ```sh
   npm run db:migrate
   ```

   It reads `DATABASE_URL` from `.env.local`, applies the SQL files in `migrations/` in order, and records each completed migration. Existing manually applied tables are preserved by the additive SQL. Repeat runs skip recorded migrations. Your existing base schema must already be initialized. The database host must provide pgvector; if it cannot enable the extension, keyword search remains available. Use a direct or session-pooled database connection for migration locking.
4. From the project folder, build embeddings for your already-ingested repository. For the repository used in the earlier search, its ID was **19**:

   ```sh
   npm run embed -- 19
   ```

   This prints batch progress (`indexed` chunks and processed `tokens`). Wait for the final summary. Repeating the command resumes missing batches; it does not recompute saved batches for the same configuration.
5. Compare both searches on exactly the same question:

   ```sh
   npm run search:compare -- 19 "how does a user sign in"
   ```

   `keyword` and `semantic` contain separate ranked evidence lists. `overlapAt10` counts shared chunk IDs; it is not an accuracy score. Scores from keyword ranking and cosine similarity use different scales and must not be compared numerically.

## Configuration

Defaults require no `.env.local` additions:

```env
# Optional; only local Ollama is supported.
EMBEDDING_PROVIDER=ollama
EMBEDDING_BASE_URL=http://localhost:11434
EMBEDDING_MODEL=nomic-embed-text
EMBEDDING_DIMENSIONS=768
# Optional automatic indexing after a successful worker ingestion:
EMBED_ON_INGEST=false
```

Only localhost/127.0.0.1/::1 origins are accepted, with redirects disabled. No remote provider receives source text. Do not use a cloud model tag. The local `nomic-embed-text` model is the tested default. If you change model, dimensions or endpoint, re-run `embed`; incompatible configurations have separate profiles. Do not update the contents of an existing model tag in place: use a distinct model tag/name for a new model build so its vectors receive a separate profile.

The adapter uses the documented [Ollama embedding endpoint](https://docs.ollama.com/api/embed). Nomic query/document task prefixes follow the [model author's instructions](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5). It requests an 8192-token context and disables silent truncation. When Ollama rejects an input for context length, the adapter isolates it, splits at Unicode code-point boundaries, embeds each piece, and combines length-weighted normalized vectors. All original evidence text remains retained; none is silently truncated. This pooled representation is approximate. Other errors still stop visibly. Database cosine distance uses [pgvector](https://github.com/pgvector/pgvector).

## Behavior and recovery

- Indexing takes the same session advisory lock as ingestion, preventing simultaneous replacement. Different repositories can be processed independently. Use direct PostgreSQL/session pooling as described in the main README.
- Indexing uses the same database session for the advisory lock and batch writes, with a 15-second heartbeat during inference. A lost connection stops indexing safely with a resume instruction; it never silently continues writing after losing its lock.
- Each successful batch commits up to 16 vectors. Transient connection/429/5xx failures retry up to three attempts with backoff; permanent failures stop the command with nonzero exit status. Progress already committed survives. Restart Ollama/fix the model, then rerun `npm run embed -- 19`.
- Empty, malformed, zero, nonfinite or wrong-dimension vectors are rejected. Search checks complete coverage for the current profile and refuses a partial corpus. Chunks from other repositories/models/dimensions never enter its cosine operation.
- Re-ingestion deletes vectors with their old chunks. Re-run embedding afterwards, or enable `EMBED_ON_INGEST=true` in the worker environment. Automatic embedding failure is logged separately: retained content and ingestion success remain usable for keyword search.
- Default project scope excludes reference/generated material and diversifies overlapping evidence. Use `--all` to include excluded categories or `--raw` for the original corpus and ranking; see [retrieval evaluation](RETRIEVAL_EVALUATION.md). These flags also work with keyword search. Coverage checks apply to the selected scope; indexing still saves every retained chunk. No re-indexing is needed for filtering.
- Similarity search is exact (no approximate vector index yet), returns existing paths/line ranges/revision SHAs, and includes a cosine similarity score, not a probability. Full-text keyword search remains unchanged.
- Content stays in the database plus local Ollama memory while processing. Embedding status is stored as per-chunk vectors; there is no dedicated embedding-job table, UI progress page or background retry scheduler yet.

## Evaluation limits

Automated tests use a local provider fixture for deterministic ranking/failure checks and real PostgreSQL/pgvector for storage and cosine queries. These prove plumbing, not model quality. Use the comparison command on real repository questions and manually inspect evidence before relying on results. General retrieval accuracy is not claimed from a smoke test. Phase 12 will introduce the issue-ranking golden dataset after production file ranking exists.


A real local-model smoke test also checked two synonym queries against three synthetic files: sign-in → session validation, and moving particles → canvas animation. Both ranked the intended file first while the keyword baseline had no matches. This is a functional check, not a repository-wide relevance benchmark. Temporary test services are not a persistent Ollama installation; follow the setup steps for regular use.
