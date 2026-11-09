import { describe, expect, it } from 'vitest';
import { planCatalogBrowse } from './catalog-browse-map';

describe('catalog-browsing intent dispatcher', () => {
  it('maps queryPage to the catalog page query with defaults', () => {
    const call = planCatalogBrowse({ action: 'queryPage' });
    expect(call.method).toBe('queryCatalog');
    if (call.method !== 'queryCatalog') throw new Error('expected queryCatalog');
    expect(call.query).toMatchObject({ collection: 'library', sort: 'title', offset: 0, limit: 100 });
  });

  it('maps queryPage with filters and paging', () => {
    const call = planCatalogBrowse({
      action: 'queryPage',
      query: { collection: 'favorites', search: 'batu', sort: 'rating', descending: true, offset: 50, limit: 25 }
    });
    if (call.method !== 'queryCatalog') throw new Error('expected queryCatalog');
    expect(call.query).toMatchObject({ collection: 'favorites', search: 'batu', sort: 'rating', offset: 50, limit: 25 });
  });

  it('maps queryGroups to the group rollup query', () => {
    const call = planCatalogBrowse({ action: 'queryGroups', by: 'artist', query: { collection: 'all' } });
    expect(call).toMatchObject({ method: 'queryGroups', by: 'artist' });
    if (call.method !== 'queryGroups') throw new Error('expected queryGroups');
    expect(call.query.collection).toBe('all');
  });

  it('rejects invalid queries before posting', () => {
    expect(() => planCatalogBrowse({ action: 'queryPage', query: { collection: 'shelf' as never } })).toThrow(
      'collection'
    );
    expect(() => planCatalogBrowse({ action: 'queryPage', query: { limit: 0 } })).toThrow('limit');
    expect(() => planCatalogBrowse({ action: 'queryPage', query: { search: 'has\0nul' } })).toThrow('search');
    expect(() => planCatalogBrowse({ action: 'queryGroups', by: 'artist', query: { limit: 501 } })).toThrow('limit');
  });

  it('rejects invalid group-by selectors and unknown intents', () => {
    expect(() => planCatalogBrowse({ action: 'queryGroups', by: 'year' as never })).toThrow('group-by');
    expect(() => planCatalogBrowse({ action: 'rescan' } as never)).toThrow('catalog-browse intent');
  });
});
