<script lang="ts">
  import { t } from 'svelte-i18n';
  import {
    flaggedBindingRole,
    flaggedProfileObservation,
    queryFlaggedCatalog,
    queryFlaggedRoots
  } from '$lib/services/libzci/flagged-observation';
  import { flaggedRestore } from '$lib/services/libzci/flagged-restore';
  import { ingestAndPlanRestore } from '$lib/services/libzci/ingest-sources';
  import { FILE_INPUT_ACCEPT } from '$lib/services/import-controller';

  type RootsState =
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'ready'; count: number }
    | { status: 'error'; message: string };

  let roots: RootsState = { status: 'idle' };

  type IngestState =
    | { status: 'idle' }
    | { status: 'working' }
    | { status: 'done'; added: number }
    | { status: 'error'; message: string };

  let ingest: IngestState = { status: 'idle' };

  type CatalogState =
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'ready'; rows: { title: string; artist: string }[] }
    | { status: 'error'; message: string };

  let catalog: CatalogState = { status: 'idle' };

  async function handleIngestFiles(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement | null;
    const files = [...(input?.files ?? [])];
    if (input) input.value = '';
    if (files.length === 0 || ingest.status === 'working') return;
    ingest = { status: 'working' };
    try {
      const { outcome } = await ingestAndPlanRestore(files);
      ingest = { status: 'done', added: outcome.appended.length };
    } catch (error) {
      ingest = { status: 'error', message: error instanceof Error ? error.message : String(error) };
    }
  }

  $: role = $flaggedBindingRole;
  $: observation = $flaggedProfileObservation;
  $: restore = $flaggedRestore;
  $: if (role === 'off' && roots.status !== 'idle') {
    roots = { status: 'idle' };
  }
  $: if (role === 'off' && catalog.status !== 'idle') {
    catalog = { status: 'idle' };
  }
  $: if (role !== 'off' && catalog.status === 'idle') {
    catalog = { status: 'loading' };
    queryFlaggedCatalog({ collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 5 }).then(
      (page) => {
        catalog = {
          status: 'ready',
          rows: page.rows.map((row) => ({
            title: row.metadata.title.trim() || row.source.display_path || `media #${row.id}`,
            artist: row.metadata.artist
          }))
        };
      },
      (error) => {
        catalog = { status: 'error', message: error instanceof Error ? error.message : String(error) };
      }
    );
  }
  $: if (role !== 'off' && roots.status === 'idle') {
    roots = { status: 'loading' };
    queryFlaggedRoots().then(
      (rows) => {
        roots = { status: 'ready', count: rows.length };
      },
      (error) => {
        roots = { status: 'error', message: error instanceof Error ? error.message : String(error) };
      }
    );
  }

  $: roleLabel =
    role === 'owner'
      ? $t('options.experimental.roleOwner', { default: 'Owner' })
      : role === 'follower'
        ? $t('options.experimental.roleFollower', { default: 'Follower' })
        : $t('options.experimental.roleOff', { default: 'Off' });
  $: accessLabel = observation.access || $t('options.experimental.none', { default: '—' });
  $: queueLabel =
    observation.queue === null
      ? $t('options.experimental.none', { default: '—' })
      : `rev ${observation.queue.revision} · ${observation.queue.rows.length} items`;
  $: catalogLabel =
    observation.catalog === null
      ? $t('options.experimental.none', { default: '—' })
      : `rev ${observation.catalog.revision} · ${observation.catalog.total} entries`;
  $: scanLabel = observation.scan.detail
    ? `${observation.scan.state} · ${observation.scan.detail}`
    : observation.scan.state;
  $: rootsLabel =
    roots.status === 'ready'
      ? `${roots.count}`
      : roots.status === 'error'
        ? roots.message
        : roots.status === 'loading'
          ? $t('options.experimental.rootsLoading', { default: 'Loading…' })
          : $t('options.experimental.none', { default: '—' });
  $: restoreLabel =
    restore.status === 'ready'
      ? restore.plan.action === 'play'
        ? $t('options.experimental.restorePlay', { default: 'Play {name}', values: { name: restore.plan.file.name } })
        : restore.plan.action === 'wait'
          ? $t('options.experimental.restoreWait', { default: 'Waiting' })
          : restore.plan.action === 're-add'
            ? $t('options.experimental.restoreReAdd', { default: 'Re-add files' })
            : restore.plan.action === 'grant-and-retry'
              ? $t('options.experimental.restoreGrantRetry', { default: 'Grant access and retry' })
              : $t('options.experimental.restoreSelectTrack', { default: 'Select a track' })
      : restore.status === 'error'
        ? restore.message
        : restore.status === 'restoring'
          ? $t('options.experimental.restoring', { default: 'Restoring…' })
          : $t('options.experimental.none', { default: '—' });
  $: ingestLabel =
    ingest.status === 'done'
      ? $t('options.experimental.ingestDone', { default: 'Added {count}', values: { count: ingest.added } })
      : ingest.status === 'error'
        ? ingest.message
        : ingest.status === 'working'
          ? $t('options.experimental.ingesting', { default: 'Ingesting…' })
          : $t('options.experimental.none', { default: '—' });
</script>

{#if role === 'off'}
<article class="view">
  <p class="no-experiments">{$t('options.experimental.empty', { default: 'No experiments' })}</p>
</article>
{:else}
<article class="view">
  <h2 class="inspector-title">{$t('options.experimental.liveProfile', { default: 'Live profile (libzci)' })}</h2>
  <dl class="inspector-facts">
    <div><dt>{$t('options.experimental.role', { default: 'Role' })}</dt><dd>{roleLabel}</dd></div>
    <div><dt>{$t('options.experimental.access', { default: 'Access' })}</dt><dd>{accessLabel}</dd></div>
    <div><dt>{$t('options.experimental.queue', { default: 'Queue' })}</dt><dd>{queueLabel}</dd></div>
    <div><dt>{$t('options.experimental.catalog', { default: 'Catalog' })}</dt><dd>{catalogLabel}</dd></div>
    <div><dt>{$t('options.experimental.scan', { default: 'Scan' })}</dt><dd>{scanLabel}</dd></div>
    <div><dt>{$t('options.experimental.roots', { default: 'Managed roots' })}</dt><dd>{rootsLabel}</dd></div>
    <div><dt>{$t('options.experimental.restore', { default: 'Restore' })}</dt><dd>{restoreLabel}</dd></div>
    <div><dt>{$t('options.experimental.ingest', { default: 'Ingest' })}</dt><dd><span>{ingestLabel}</span> <input class="ingest-input" type="file" multiple accept={FILE_INPUT_ACCEPT} disabled={ingest.status === 'working'} on:change={(event) => void handleIngestFiles(event)} /></dd></div>
  </dl>
  {#if catalog.status !== 'idle'}
  <h2 class="inspector-title library-title">{$t('options.experimental.library', { default: 'Library' })}</h2>
    {#if catalog.status === 'ready'}
  <ul class="library-rows">
      {#each catalog.rows as row}
    <li><span class="row-title">{row.title}</span>{#if row.artist} <span class="row-artist">{row.artist}</span>{/if}</li>
      {/each}
      {#if catalog.rows.length === 0}
    <li class="row-empty">{$t('options.experimental.libraryEmpty', { default: 'No library entries yet' })}</li>
      {/if}
  </ul>
    {:else if catalog.status === 'error'}
  <p class="row-error" role="alert">{catalog.message}</p>
    {:else}
  <p class="row-loading">{$t('options.experimental.libraryLoading', { default: 'Loading library…' })}</p>
    {/if}
  {/if}
</article>
{/if}

<style>
  .no-experiments {
    margin: 2rem 0;
    color: var(--muted);
    text-align: center;
  }
  .inspector-title {
    margin: 0 0 0.5rem;
    font-size: 1rem;
  }
  .inspector-facts {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25rem 1rem;
    margin: 0;
  }
  .inspector-facts > div {
    display: contents;
  }
  .inspector-facts dt {
    color: var(--muted);
  }
  .inspector-facts dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .ingest-input {
    display: block;
    margin-top: 0.25rem;
    font-size: 0.85rem;
    max-width: 100%;
  }
  .library-title {
    margin-top: 1rem;
  }
  .library-rows {
    margin: 0;
    padding-left: 1.1rem;
    display: grid;
    gap: 0.15rem;
  }
  .row-artist,
  .row-empty,
  .row-loading {
    color: var(--muted);
  }
  .row-error {
    color: var(--danger);
  }
</style>
