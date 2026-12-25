import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { emptyDraft } from '../domain/navigation';
import { Repository } from './database';
import { BlobSource, inspectPackage } from '../map/package';

it('restores drafts and routes across repository instances', async () => {
  const name = `test-${crypto.randomUUID()}`;
  const repo = new Repository(name);
  const draft = { ...emptyDraft(), name: 'Ilha Anchieta', points: [{ lng: -45.05, lat: -23.55 }, { lng: -45.02, lat: -23.53 }] };
  await repo.saveDraft(draft);
  await repo.saveRoute({ ...draft, id: 'route-1', savedAt: new Date().toISOString() });
  await repo.saveLanguage('es');
  const reopened = new Repository(name);
  expect(await reopened.draft()).toEqual(draft);
  expect(await reopened.routes()).toHaveLength(1);
  expect(await reopened.language()).toBe('es');
  await reopened.deleteRoute('route-1');
  expect(await reopened.routes()).toEqual([]);
});

it('does not overwrite a good draft with invalid state', async () => {
  const repo = new Repository(`test-${crypto.randomUUID()}`);
  await repo.saveDraft(emptyDraft());
  await expect(repo.saveDraft({ ...emptyDraft(), points: [{ lng: 200, lat: 0 }] })).rejects.toThrow();
  expect(await repo.draft()).toEqual(emptyDraft());
});

it('rejects truncated imports and out-of-bounds reads', async () => {
  await expect(inspectPackage(new Blob(['bad']), 'bad')).rejects.toThrow('PMTiles');
  const source = new BlobSource(new Blob(['abc']), 'test');
  await expect(source.getBytes(2, 2)).rejects.toThrow('truncado');
  await expect(source.getBytes(-1, 1)).rejects.toThrow('truncado');
});
