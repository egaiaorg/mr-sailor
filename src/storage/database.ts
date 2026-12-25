import { isDraft, type Draft, type SavedRoute } from '../domain/navigation';
import { isLanguage, translateSource, type Language } from '../i18n';

export type MapPackage = {
  id: 'active';
  blob: Blob;
  name: string;
  bounds: [number, number, number, number];
  minZoom: number;
  maxZoom: number;
  dataDate: string | null;
  savedAt: string;
};
export type MapView = { center: [number, number]; zoom: number; catalog: boolean; global?: boolean };
function isSavedRoute(value: unknown): value is SavedRoute {
  if (!isDraft(value)) return false;
  const route = value as Draft & { id?: unknown; savedAt?: unknown };
  return typeof route.id === 'string' && typeof route.savedAt === 'string' && Number.isFinite(Date.parse(route.savedAt));
}
export class Repository {
  private opening: Promise<IDBDatabase> | undefined;
  constructor(private readonly dbName = 'mr-sailor-v1') {}

  private db(): Promise<IDBDatabase> {
    if (!this.opening) {
      this.opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(this.dbName, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('state');
          request.result.createObjectStore('routes', { keyPath: 'id' });
          request.result.createObjectStore('maps', { keyPath: 'id' });
        };
        request.onsuccess = () => {
          request.result.onversionchange = () => request.result.close();
          resolve(request.result);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Feche outras abas do aplicativo para abrir o armazenamento.'));
      });
    }
    return this.opening;
  }

  private async read(store: string, key?: IDBValidKey): Promise<unknown> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readonly');
      const request = key === undefined ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      tx.onabort = () => reject(tx.error ?? new Error('Leitura local interrompida.'));
    });
  }
  private async write(store: string, action: (store: IDBObjectStore) => void): Promise<void> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Não foi possível salvar no dispositivo.'));
      tx.onabort = () => reject(tx.error ?? new Error('Gravação local interrompida.'));
      action(tx.objectStore(store));
    });
  }
  async draft(): Promise<Draft | undefined> {
    const value = await this.read('state', 'draft');
    if (value === undefined) return undefined;
    if (!isDraft(value)) throw new Error('Rascunho local inválido. Ele não foi apagado; os cálculos continuam disponíveis.');
    return value;
  }
  saveDraft(draft: Draft) {
    if (!isDraft(draft)) return Promise.reject(new Error('Rascunho inválido; corrija os campos antes de salvar.'));
    return this.write('state', store => { store.put(draft, 'draft'); });
  }
  async language(): Promise<Language | undefined> {
    const value = await this.read('state', 'language');
    if (value === undefined) return undefined;
    if (!isLanguage(value)) throw new Error('Idioma salvo inválido. Português foi mantido como padrão.');
    return value;
  }
  saveLanguage(value: Language) { return this.write('state', store => { store.put(value, 'language'); }); }
  async mapView(): Promise<MapView | undefined> {
    const value = await this.read('state', 'map-view');
    if (value === undefined) return undefined;
    if (typeof value !== 'object' || value === null || !('center' in value) || !Array.isArray(value.center)
      || value.center.length !== 2 || !value.center.every(Number.isFinite)
      || value.center[0] < -180 || value.center[0] > 180 || value.center[1] < -85 || value.center[1] > 85
      || !('zoom' in value) || typeof value.zoom !== 'number' || !Number.isFinite(value.zoom) || value.zoom < 0 || value.zoom > 24
      || !('catalog' in value) || typeof value.catalog !== 'boolean'
      || ('global' in value && typeof value.global !== 'boolean')) throw new Error(translateSource('Posição do mapa salva inválida.'));
    return value as MapView;
  }
  saveMapView(value: MapView) { return this.write('state', store => { store.put(value, 'map-view'); }); }
  async routes(): Promise<SavedRoute[]> {
    const values = await this.read('routes');
    if (!Array.isArray(values) || !values.every(isSavedRoute)) {
      throw new Error('Há rotas locais inválidas. Os registros originais foram preservados.');
    }
    return values.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }
  saveRoute(route: SavedRoute) {
    if (!isDraft(route) || !route.id || !Number.isFinite(Date.parse(route.savedAt))) {
      return Promise.reject(new Error('Rota inválida.'));
    }
    return this.write('routes', store => { store.put(route); });
  }
  deleteRoute(id: string) { return this.write('routes', store => { store.delete(id); }); }
  async map(): Promise<MapPackage | undefined> {
    const value = await this.read('maps', 'active');
    if (value === undefined) return undefined;
    if (typeof value !== 'object' || value === null) throw new Error('Pacote local inválido.');
    const m = value as Partial<MapPackage>;
    if (!(m.blob instanceof Blob) || typeof m.name !== 'string'
      || !Array.isArray(m.bounds) || m.bounds.length !== 4 || !m.bounds.every(Number.isFinite)
      || typeof m.minZoom !== 'number' || typeof m.maxZoom !== 'number') {
      throw new Error('Pacote local inválido. Baixe ou importe o mapa novamente.');
    }
    return value as MapPackage;
  }
  saveMap(map: MapPackage) { return this.write('maps', store => { store.put(map); }); }
}

export function storageError(error: unknown): string {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return translateSource('Espaço insuficiente no dispositivo. Libere armazenamento e tente novamente; o mapa anterior foi preservado.');
  }
  return translateSource(error instanceof Error ? error.message : 'Falha no armazenamento local. Seus dados não foram confirmados como salvos.');
}
