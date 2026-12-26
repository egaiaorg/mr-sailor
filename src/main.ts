import maplibregl, { type GeoJSONSource } from 'maplibre-gl';
import { PMTiles, Protocol } from 'pmtiles';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles.css';
import {
  displayFuel, displaySpeed, distanceMeters, emptyDraft, estimate, greatCircle, isPoint,
  METERS_PER_NM, toKnots, toLiters, type Draft, type Point, type SavedRoute,
} from './domain/navigation';
import { Repository, storageError, type MapPackage, type MapView } from './storage/database';
import { BlobSource, checkSpace, downloadPackage, inspectPackage, UBATUBA_BOUNDS } from './map/package';
import { globalMapStyle, mapStyle, placeLabel } from './map/style';
import { ProgressivePMTiles, TileCache, tileIntersects } from './map/tile-cache';
import { CatalogPMTiles, CATALOG_INFO, CATALOG_KEY, inCatalog, REGIONAL_MAPS } from './map/catalog';
import { GlobalMap, type GlobalSource } from './map/global-map';
import { bindStaticTranslations, getLanguage, isLanguage, locale, setLanguage, t, translateSource, type MessageKey } from './i18n';

const icons = {
  boat: '<path d="M12 3v13M11 4 5 13h6zm3 3 5 6h-5zM3 17h18l-3 4H6z"/>',
  pin: '<path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m16 8-3 5-5 3 3-5z"/>',
  location: '<circle cx="12" cy="12" r="6"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/><circle cx="12" cy="12" r="1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  undo: '<path d="m8 4-5 5 5 5M3 9h11a7 7 0 0 1 0 14"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  save: '<path d="M5 3h12l4 4v14H3V3zM7 3v6h10V3M7 21v-8h10v8"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  fuel: '<path d="M3 21V5a2 2 0 0 1 2-2h7v18M3 10h9M1 21h13M12 11h2l2 7h3V9l-3-4M17 6l3 3"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  fit: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  settings: '<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm-1.7-5h3.4l.5 2.2 1.5.6 1.9-1.2L20 7l-1.2 1.9.6 1.5 2.2.5v3.4l-2.2.5-.6 1.5L20 18.2l-2.4 2.4-1.9-1.2-1.5.6-.5 2.2h-3.4L9.8 20l-1.5-.6-1.9 1.2L4 18.2l1.2-1.9-.6-1.5-2.2-.5v-3.4l2.2-.5.6-1.5L4 7l2.4-2.4 1.9 1.2 1.5-.6z"/>',
  wave: '<path d="M2 8q3-4 6 0t6 0 6 0M2 16q3-4 6 0t6 0 6 0"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01"/>',
};
type Icon = keyof typeof icons;
const icon = (name: Icon) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const el = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Elemento ausente: ${id}`);
  return node as T;
};
const text = (id: string, value: string) => { el(id).textContent = translateSource(value); };
const format = (value: number, digits = 1) => Number.isFinite(value)
  ? value.toLocaleString(locale(), { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '—';
const html = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const repo = new Repository();
let draft: Draft = emptyDraft();
let savedRoutes: SavedRoute[] = [];
let currentRouteId: string | null = null;
let editing = false;
let history: Point[][] = [];
let markers: maplibregl.Marker[] = [];
let gpsMarker: maplibregl.Marker | undefined;
let map: maplibregl.Map | undefined;
let activePackage: MapPackage | undefined;
let activeReader: PMTiles | undefined;
let catalogMode = false;
let globalMode = false;
let globalSource: GlobalSource | undefined;
let globalPreparing = false;
let globalMetadataPending = false;
let globalLimitReached = false;
let locationRequest: AbortController | undefined;
let restoredView: MapView | undefined;
let cartographyFailed = false;
let cacheFailed = false;
let movementTimer: ReturnType<typeof setTimeout> | undefined;
let packageInfo: Pick<MapPackage, 'bounds' | 'minZoom' | 'maxZoom'> = { bounds: UBATUBA_BOUNDS, minZoom: 0, maxZoom: 14 };
let abortDownload: AbortController | undefined;
let saveQueue = Promise.resolve();
let shellReady = false;
let departureInvalid = false;
const protocol = new Protocol();
maplibregl.addProtocol('pmtiles', protocol.tile);
const base = new URL(import.meta.env.BASE_URL, document.baseURI);
const tileCache = new TileCache();
const regionalReaders = REGIONAL_MAPS.map(region => ({
  bounds: region.bounds,
  reader: new ProgressivePMTiles(new URL(`maps/${region.file}?v=${CATALOG_KEY}`, base).href, tileCache, cacheError),
}));
const regionalUrl = regionalReaders[0].reader.source.getKey();
function cacheError(error: unknown) {
  console.error('Cache cartográfico:', error);
  if (!cacheFailed) notify(t('cacheFailure', { error: storageError(error) }), true);
  cacheFailed = true;
  text('auto-map-state', t('cacheFailure', { error: storageError(error) }));
  text('global-map-state', t('cacheFailure', { error: storageError(error) }));
}
const globalTiles = new GlobalMap(tileCache, cacheError, () => {
  globalLimitReached = true;
  text('global-map-state', t('globalLimit'));
  notify(t('globalLimit'));
});
maplibregl.addProtocol('sailor', async (params, controller) => {
  const match = /^sailor:\/\/global\/([^/]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(params.url);
  if (!match) throw new Error(t('globalInvalid'));
  return { data: await globalTiles.tile(decodeURIComponent(match[1]), Number(match[2]), Number(match[3]),
    Number(match[4]), controller.signal) };
});
protocol.add(regionalReaders[0].reader);
protocol.add(new CatalogPMTiles(regionalReaders,
  async (z, x, y, signal) => {
    if (activeReader && activePackage && z >= activePackage.minZoom && z <= activePackage.maxZoom
      && tileIntersects(z, x, y, activePackage.bounds)) {
      return await activeReader.getZxy(z, x, y, signal) ?? { data: new ArrayBuffer(0) };
    }
    return undefined;
  }, () => activeReader?.getHeader()));

el('app').innerHTML = `
  <header class="topbar">
    <a class="brand" href="${base.href}" aria-label="Mr. Sailor, início">
      <span class="brand-mark">${icon('boat')}</span>
      <span>mr. sailor<span class="brand-dot">.</span><small>SEU PRÓXIMO RUMO</small></span>
    </a>
    <div class="header-center">${icon('compass')} <span id="header-region">Ubatuba, litoral norte</span> <span class="tag">PLANEJADOR</span></div>
    <div class="header-actions">
      <select id="language-select" class="language-select" aria-label="Idioma"><option value="pt">PT</option><option value="en">EN</option><option value="es">ES</option></select>
      <span id="network-status" class="network-status"></span>
      <button id="offline-open" class="button subtle" aria-label="Levar offline">${icon('download')} <span>Levar offline</span></button>
      <button id="guide-open" class="icon-button guide-open" aria-label="Abrir guia rápido" title="Abrir guia rápido">${icon('help')}</button>
      <button id="settings-open" class="icon-button" aria-label="Configurações da viagem e embarcação" title="Configurações da viagem e embarcação">${icon('settings')}</button>
      <button id="mobile-menu" class="icon-button mobile-only" aria-label="Abrir planejamento" aria-expanded="false">${icon('menu')}</button>
    </div>
  </header>
  <main class="workspace">
    <aside id="sidebar" class="sidebar" aria-label="Planejamento da rota">
      <div class="sidebar-scroll">
        <div class="eyebrow">MENOS CONTAS. MAIS MAR.</div>
        <h1>Seu próximo<br><em>rumo começa aqui.</em></h1>
        <p class="intro">Trace o caminho. Veja o tempo e o combustível. Vá preparado.</p>
        <div class="section-heading"><h2>${icon('pin')} Sua rota</h2><span id="point-count" class="pill">0 pontos</span></div>
        <label class="sr-only" for="route-name">Nome da rota</label>
        <input id="route-name" class="route-name" placeholder="Dê um nome à sua próxima saída" maxlength="120" />
        <button id="edit-route" class="button primary wide" aria-pressed="false">${icon('plus')} Marcar pontos no mapa</button>
        <p id="edit-help" class="field-help">Ative para marcar. Desative para explorar o mapa.</p>
        <ol id="points" class="point-list"></ol>
        <div id="empty-route" class="empty-route">${icon('wave')}<p>Um ponto de partida.<br>Um destino. O caminho é seu.</p></div>
        <div class="route-actions">
          <button id="undo" class="button subtle" disabled>${icon('undo')} Desfazer</button>
          <button id="clear-route" class="button subtle" disabled>${icon('trash')} Limpar</button>
          <button id="fit-route" class="icon-button" aria-label="Enquadrar rota" disabled>${icon('fit')}</button>
        </div>
        <p id="settings-feedback" class="inline-error" role="status"></p>
        <div class="save-row"><button id="save-route" class="button primary wide" disabled>${icon('save')} Salvar rota no dispositivo</button></div>
        <details class="saved-section">
          <summary>Rotas salvas <span id="saved-count" class="pill">0</span></summary>
          <div id="saved-routes"></div>
        </details>
        <p class="local-note">${icon('check')} Seus dados ficam neste dispositivo.</p>
      </div>
      <div class="sidebar-footer"><strong>Planejar não é navegar.</strong> Confira cartas oficiais e as condições antes de sair.</div>
    </aside>
    <section class="map-section" aria-label="Mapa e estimativas">
      <div id="map" role="region" aria-label="Mapa de Ubatuba. Ative marcar pontos para traçar sua rota."></div>
      <div class="map-top">
        <div class="map-label"><span class="map-label-dot"></span><div><strong id="map-region">Ubatuba e ilhas</strong><small id="map-status">Carregando cartografia…</small></div></div>
        <button id="locate" class="button map-button">${icon('location')} Minha localização</button>
      </div>
      <button id="map-hint" class="map-hint" aria-pressed="false">${icon('pin')} Marcar pontos para começar sua rota</button>
      <div class="coverage-notices">
        <details id="automatic-warning" class="coverage-info" hidden>
          <summary id="automatic-warning-label"></summary>
          <p id="automatic-warning-text"></p>
        </details>
        <div id="coverage-warning" class="coverage-warning" role="status" hidden></div>
      </div>
      <div id="ocean-caption" class="ocean-caption" aria-hidden="true">ATLÂNTICO<br><span>23° S · 45° W</span></div>
      <div class="zoom-controls"><button id="zoom-in" aria-label="Aumentar zoom">+</button><button id="zoom-out" aria-label="Diminuir zoom">−</button></div>
      <div class="map-bottom">
        <p id="gps-status" class="gps-status" role="status"></p>
        <button id="trip-toggle" class="trip-toggle" aria-expanded="false" aria-controls="trip-details" aria-label="Ver detalhes da viagem" title="Ver detalhes da viagem">${icon('clock')}<span id="chip-duration">—</span>${icon('fuel')}<span id="chip-fuel">—</span></button>
        <div id="trip-details" class="trip-details" hidden>
          <div class="metrics" aria-label="Estimativas da rota" aria-live="polite" aria-atomic="true">
            <div class="metric"><div class="metric-label">${icon('compass')} DISTÂNCIA</div><strong><span id="distance-nm">—</span> <small>NM</small></strong><span id="distance-other" class="metric-detail">Marque ao menos dois pontos</span></div>
            <div class="metric"><div class="metric-label">${icon('clock')} TEMPO DE VIAGEM</div><strong id="duration">—</strong><span id="arrival" class="metric-detail">Chegada estimada</span></div>
            <div class="metric"><div class="metric-label">${icon('fuel')} CONSUMO ESTIMADO</div><strong id="fuel">—</strong><span id="fuel-detail" class="metric-detail">Informe o consumo do motor</span></div>
            <div class="metric reserve-metric"><div class="metric-label">${icon('check')} LEVE COM RESERVA</div><strong id="fuel-reserve">—</strong><span id="reserve-detail" class="metric-detail">Inclui 20% adicionais</span></div>
          </div>
          <div class="safety-strip"><span>ESTIMATIVAS, NÃO CARTA NÁUTICA</span> Trechos diretos podem cruzar terra e perigos. Sem profundidade, maré, vento ou corrente.</div>
        </div>
      </div>
    </section>
  </main>
  <div id="notification" class="notification" role="alert" hidden><span id="notification-text"></span><button id="dismiss-notification" class="icon-button" aria-label="Fechar mensagem">${icon('close')}</button></div>
  <dialog id="guide-dialog" class="guide-dialog" aria-labelledby="guide-title">
    <div class="guide-head">
      <span class="guide-badge">${icon('boat')}</span>
      <div><h2 id="guide-title"></h2><p id="guide-sub"></p></div>
      <button id="guide-close" class="icon-button" aria-label="Fechar">${icon('close')}</button>
    </div>
    <ol id="guide-steps" class="guide-steps" tabindex="0"></ol>
    <button id="guide-start" class="button primary wide"></button>
  </dialog>
  <dialog id="settings-dialog" aria-labelledby="settings-title">
    <div class="dialog-heading"><h2 id="settings-title">Configurações da viagem e embarcação</h2><button id="settings-close" class="icon-button" aria-label="Fechar">${icon('close')}</button></div>
    <section class="settings-section" aria-labelledby="trip-settings-title">
      <h3 id="trip-settings-title">Configurações da viagem</h3>
      <div class="field">
        <label for="departure-mode">Partida</label>
        <select id="departure-mode"><option value="now">Agora</option><option value="scheduled">Escolher horário</option></select>
        <label for="departure-time" class="sr-only">Data e horário de partida</label>
        <input id="departure-time" type="datetime-local" hidden />
      </div>
      <div class="field">
        <label for="reserve">Reserva adicional de combustível</label>
        <div class="unit-input"><input id="reserve" type="number" min="0" step="any" inputmode="decimal" /><span class="unit-label">%</span></div>
      </div>
    </section>
    <section class="settings-section" aria-labelledby="display-settings-title">
      <h3 id="display-settings-title">Exibição</h3>
      <div class="field">
        <label for="text-size">Tamanho do texto</label>
        <select id="text-size"><option value="normal">Normal</option><option value="large">Grande</option><option value="xlarge">Muito grande</option></select>
      </div>
      <button id="guide-open-settings" class="button subtle wide" type="button">${icon('help')} Abrir guia rápido</button>
    </section>
    <section class="settings-section" aria-labelledby="boat-settings-title">
      <h3 id="boat-settings-title">Sua embarcação</h3>
      <div class="segmented" role="group" aria-label="Tipo de embarcação">
        <button id="motorboat" aria-pressed="true">Lancha</button><button id="sailboat" aria-pressed="false">Veleiro</button>
      </div>
      <div class="field">
        <label for="speed">Velocidade de cruzeiro</label>
        <div class="unit-input"><input id="speed" type="number" min="0.01" step="any" inputmode="decimal" /><select id="speed-unit" aria-label="Unidade de velocidade"><option value="kn">nós</option><option value="kmh">km/h</option></select></div>
        <p class="field-help">Sugestão inicial, não uma média garantida. Ajuste à sua embarcação.</p>
      </div>
      <div class="field">
        <label for="consumption">Consumo do motor <span class="required">obrigatório</span></label>
        <div class="unit-input"><input id="consumption" type="number" min="0" step="any" inputmode="decimal" placeholder="Informe o consumo" /><select id="fuel-unit" aria-label="Unidade de combustível"><option value="l">L/h</option><option value="gal">gal US/h</option></select></div>
        <label id="zero-row" class="checkbox-row" hidden><input id="confirm-zero" type="checkbox" /> Confirmo consumo de propulsão zero</label>
      </div>
      <p id="boat-error" class="inline-error" role="status"></p>
    </section>
    <button id="settings-close-bottom" class="button primary wide" type="button"></button>
  </dialog>
  <dialog id="offline-dialog" aria-labelledby="offline-title">
    <div class="dialog-heading"><div><span class="eyebrow">PREPARE ANTES DE SAIR</span><h2 id="offline-title">O mar nem sempre tem sinal.</h2></div><button id="offline-close" class="icon-button" aria-label="Fechar">${icon('close')}</button></div>
    <p>Leve o aplicativo e a cartografia de Ubatuba no dispositivo. A primeira abertura e o download precisam de internet.</p>
    <div class="offline-card"><div class="offline-card-icon">${icon('download')}</div><div><strong>Ubatuba e ilhas</strong><p>3,11 MiB · zoom até 14 · dados OSM 25/12/2026</p><small>45,25° W a 44,55° W · 23,85° S a 23,15° S</small></div></div>
    <div class="offline-checks"><p id="shell-state">Interface: ainda não preparada</p><p id="package-state">Mapa: ainda não salvo</p></div>
    <div class="offline-card"><div class="offline-card-icon">${icon('compass')}</div><div><strong>${t('automaticMap')}</strong><p>${t('automaticHelp')}</p><small id="auto-map-state" role="status"></small></div></div>
    <div class="offline-card"><div class="offline-card-icon">${icon('location')}</div><div><strong>${t('globalMap')}</strong><p>${t('globalHelp')}</p><small id="global-map-state" role="status"></small></div></div>
    <button id="download-map" class="button primary wide">${icon('download')} Baixar mapa de Ubatuba</button>
    <progress id="download-progress" max="100" value="0" hidden aria-label="Progresso do download"></progress>
    <button id="cancel-download" class="button subtle wide" hidden>Cancelar preparação</button>
    <p id="download-state" class="field-help" role="status"></p>
    <div class="import-row"><label for="map-file" class="button subtle wide">${icon('plus')} Importar outro pacote PMTiles</label><input id="map-file" type="file" accept=".pmtiles" class="sr-only" /></div>
    <p class="field-help">PMTiles v3, vetorial Protomaps v4, até 100 MiB. O pacote inteiro precisa estar completo. Mapas com outro schema não são compatíveis.</p>
    <button id="persist-storage" class="button subtle wide">Solicitar armazenamento persistente</button>
    <p id="persistence-state" class="field-help" role="status"></p>
    <p class="offline-warning">O navegador pode apagar dados locais, especialmente no modo privado. Confira o mapa offline antes de embarcar. Nem todo dispositivo oferece GPS sem internet.</p>
    <button id="offline-close-bottom" class="button primary wide" type="button"></button>
    <details class="privacy"><summary>Fontes, privacidade e limites</summary><p>© OpenStreetMap contributors (ODbL), Natural Earth e Protomaps. Este mapa não é uma carta náutica oficial. Não contém garantia de obstáculos, profundidade ou segurança. Sem contas ou telemetria. Consultas ao mapa online revelam a área ao host deste site; os pontos e a posição GPS não são enviados. O mapa local evita essas consultas. Dados locais não substituem um backup.</p><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">Licença e atribuição OpenStreetMap</a></details>
  </dialog>
  <dialog id="confirm-dialog" aria-labelledby="confirm-title"><h2 id="confirm-title"></h2><p id="confirm-description"></p><div class="confirm-buttons"><button id="confirm-no" class="button subtle">Cancelar</button><button id="confirm-yes" class="button primary">Confirmar</button></div></dialog>
`;

const refreshStaticTranslations = bindStaticTranslations(el('app'), [
  'point-count', 'points', 'empty-route', 'edit-route', 'edit-help', 'map-hint', 'saved-routes',
  'header-region', 'map-region', 'map-status', 'coverage-warning', 'automatic-warning-label', 'automatic-warning-text', 'gps-status', 'notification-text', 'auto-map-state', 'global-map-state',
  'distance-nm', 'chip-duration', 'chip-fuel', 'distance-other', 'duration', 'arrival', 'fuel', 'fuel-detail', 'fuel-reserve',
  'reserve-detail', 'boat-error', 'settings-feedback', 'shell-state', 'package-state', 'download-state', 'network-status',
  'persistence-state', 'confirm-title', 'confirm-description',
]);

const TEXT_SIZE_KEY = 'mr-sailor-text-size';
function readTextSize() {
  try { return localStorage.getItem(TEXT_SIZE_KEY) ?? 'normal'; } catch { return 'normal'; }
}
function applyTextSize(value: string) {
  const size = ['large', 'xlarge'].includes(value) ? value : 'normal';
  document.documentElement.dataset.textSize = size;
  return size;
}
applyTextSize(readTextSize());

const GUIDE_KEY = 'mr-sailor-guide-seen';
function readGuideSeen() {
  try { return localStorage.getItem(GUIDE_KEY) === '1'; } catch { return true; }
}
function renderGuide() {
  const steps: Array<[Icon, MessageKey, MessageKey]> = [
    ['compass', 'guide1t', 'guide1d'], ['settings', 'guide2t', 'guide2d'], ['pin', 'guide3t', 'guide3d'],
    ['clock', 'guide4t', 'guide4d'], ['save', 'guide5t', 'guide5d'], ['check', 'guide6t', 'guide6d'],
  ];
  text('guide-title', t('guideTitle'));
  text('guide-sub', t('guideSub'));
  text('guide-start', t('guideStart'));
  text('settings-close-bottom', t('close'));
  text('offline-close-bottom', t('close'));
  el('guide-close').setAttribute('aria-label', t('close'));
  el('guide-steps').innerHTML = steps.map(([name, title, body], i) =>
    `<li class="guide-step"><span class="guide-icon guide-icon-${i}">${icon(name)}</span><div><h3>${t(title)}</h3><p>${t(body)}</p></div></li>`).join('');
}

function refreshLanguage() {
  renderGuide();
  document.documentElement.lang = locale();
  document.documentElement.dir = 'ltr';
  document.title = t('siteTitle');
  refreshStaticTranslations();
  el<HTMLSelectElement>('language-select').value = getLanguage();
  el('empty-route').innerHTML = `${icon('wave')}<p>${t('emptyStart')}<br>${t('emptyEnd')}</p>`;
  el('ocean-caption').innerHTML = `${t('atlantic')}<br><span>23° S · 45° W</span>`;
  text('map-region', globalMode ? t('globalMap') : catalogMode ? t('automaticMap') : activePackage?.name ?? t('ubatuba'));
  text('header-region', globalMode ? t('globalMap') : catalogMode ? t('automaticMap') : t('region'));
  for (const id of ['map-status', 'gps-status', 'notification-text', 'global-map-state']) text(id, el(id).textContent ?? '');
  renderEditingLabels();
  renderRoute(); renderSaved(); updateOfflineState();
  map?.getCanvas().setAttribute('aria-label', t('mapLabel'));
  for (const layer of ['places', 'coastal-labels']) {
    if (map?.getLayer(layer)) map.setLayoutProperty(layer, 'text-field', placeLabel(globalMode));
  }
}

function notify(message: string, error = false) {
  text('notification-text', message);
  el('notification').classList.toggle('error', error);
  el('notification').hidden = false;
}
function confirmAction(title: string, description: string, action: () => void) {
  text('confirm-title', title);
  text('confirm-description', description);
  const dialog = el<HTMLDialogElement>('confirm-dialog');
  el('confirm-yes').onclick = () => { dialog.close(); action(); };
  el('confirm-no').onclick = () => dialog.close();
  dialog.showModal();
}
function persist() {
  const snapshot = structuredClone(draft);
  saveQueue = saveQueue.then(() => repo.saveDraft(snapshot)).catch(error => {
    notify(t('draftNotSaved', { error: storageError(error) }), true);
  });
}
function checkpoint() { history.push(structuredClone(draft.points)); }
function changedPoints() { renderRoute(); renderMetrics(); persist(); }
function syncForm() {
  el<HTMLInputElement>('route-name').value = draft.name;
  const boat = draft.boat;
  el<HTMLInputElement>('speed').value = boat.speedKnots === null ? '' : String(Number(displaySpeed(boat.speedKnots, boat.speedUnit).toFixed(6)));
  el<HTMLInputElement>('consumption').value = boat.litersPerHour === null ? '' : String(Number(displayFuel(boat.litersPerHour, boat.fuelUnit).toFixed(6)));
  el<HTMLInputElement>('reserve').value = String(boat.reservePercent);
  el<HTMLSelectElement>('speed-unit').value = boat.speedUnit;
  el<HTMLSelectElement>('fuel-unit').value = boat.fuelUnit;
  el<HTMLInputElement>('confirm-zero').checked = boat.zeroConsumptionConfirmed;
  el('zero-row').hidden = boat.litersPerHour !== 0;
  el('motorboat').setAttribute('aria-pressed', String(boat.type === 'motorboat'));
  el('sailboat').setAttribute('aria-pressed', String(boat.type === 'sailboat'));
  el<HTMLSelectElement>('departure-mode').value = draft.departure ? 'scheduled' : 'now';
  el('departure-time').hidden = !draft.departure;
  if (draft.departure) {
    const d = new Date(draft.departure);
    el<HTMLInputElement>('departure-time').value = localDateTime(d);
  }
  renderMetrics();
}
function localDateTime(d: Date) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function renderMetrics() {
  const departure = draft.departure ? new Date(draft.departure) : new Date();
  const r = estimate(draft.points, draft.boat, departure);
  text('distance-nm', r.hasRoute ? format(r.meters / METERS_PER_NM, 2) : '—');
  text('distance-other', r.hasRoute ? `${format(r.meters / 1000, 2)} km · ${format(r.meters, 0)} m` : t('twoPoints'));
  const minutes = r.hours !== null && Number.isFinite(r.hours) ? Math.round(r.hours * 60) : null;
  text('duration', minutes === null ? '—' : minutes === 0 && r.meters > 0 ? t('underMinute') : t('durationValue', { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, '0') }));
  const arrival = !departureInvalid && r.arrival ? r.arrival : null;
  text('arrival', arrival ? t('arrival', { date: arrival.toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) }) : t('arrivalPlaceholder'));
  const unit = draft.boat.fuelUnit === 'l' ? 'L' : 'gal US';
  const fuelText = (liters: number | null) => liters === null ? '—' : `${format(displayFuel(liters, draft.boat.fuelUnit), 1)} ${unit}`;
  text('fuel', fuelText(r.liters));
  text('fuel-reserve', fuelText(r.requiredLiters));
  text('chip-duration', el('duration').textContent ?? '—');
  text('chip-fuel', fuelText(r.requiredLiters));
  text('fuel-detail', r.liters !== null ? 'Consumo do motor, sem reserva' : 'Informe o consumo do motor');
  text('reserve-detail', t('includesReserve', { n: Number.isFinite(draft.boat.reservePercent)
    ? draft.boat.reservePercent.toLocaleString(locale(), { maximumFractionDigits: 6 }) : '—' }));
  const errors = [];
  if (draft.boat.speedKnots === null || !Number.isFinite(draft.boat.speedKnots) || draft.boat.speedKnots <= 0) errors.push('Informe uma velocidade maior que zero.');
  if (draft.boat.litersPerHour === null) errors.push('Informe o consumo real do motor para estimar combustível.');
  if (draft.boat.litersPerHour === 0 && !draft.boat.zeroConsumptionConfirmed) errors.push('Confirme explicitamente o consumo zero.');
  if (!Number.isFinite(draft.boat.reservePercent) || draft.boat.reservePercent < 0) errors.push('Informe uma reserva não negativa.');
  if (departureInvalid) errors.push('Informe uma data e um horário de partida válidos.');
  text('boat-error', errors.map(translateSource).join(' '));
  text('settings-feedback', errors.map(translateSource).join(' '));
  el<HTMLButtonElement>('save-route').disabled = draft.points.length < 2 || departureInvalid || !Number.isFinite(draft.boat.reservePercent);
}
function renderRoute() {
  text('point-count', draft.points.length === 1 ? t('onePoint') : t('points', { n: draft.points.length }));
  el('empty-route').hidden = draft.points.length > 0;
  el<HTMLButtonElement>('undo').disabled = history.length === 0;
  el<HTMLButtonElement>('clear-route').disabled = draft.points.length === 0;
  el<HTMLButtonElement>('fit-route').disabled = draft.points.length === 0;
  const list = el('points');
  list.replaceChildren();
  draft.points.forEach((point, i) => {
    const item = document.createElement('li');
    const km = i === 0 ? t('routeStart') : t('leg', { distance: format(distanceMeters(draft.points[i - 1], point) / METERS_PER_NM, 2) });
    item.innerHTML = `<span class="point-number">${i + 1}</span><div><strong>${i === 0 ? t('departure') : t('routePoint', { n: i + 1 })}</strong><small>${km}</small><div class="coordinates"><label>Lat<input type="number" step="any" min="-85" max="85" value="${point.lat.toFixed(6)}" aria-label="${t('latitude', { n: i + 1 })}" /></label><label>Lon<input type="number" step="any" min="-180" max="180" value="${point.lng.toFixed(6)}" aria-label="${t('longitude', { n: i + 1 })}" /></label></div></div><button class="icon-button" aria-label="${t('removePoint', { n: i + 1 })}">${icon('close')}</button>`;
    item.querySelector('button')!.onclick = () => { checkpoint(); draft.points.splice(i, 1); changedPoints(); };
    const inputs = item.querySelectorAll('input');
    inputs.forEach(input => input.addEventListener('change', () => {
      const next = { lat: inputs[0].valueAsNumber, lng: inputs[1].valueAsNumber };
      if (!isPoint(next)) { notify('Latitude ou longitude inválida. Use coordenadas dentro dos limites do mapa.', true); renderRoute(); return; }
      checkpoint(); draft.points[i] = next; changedPoints();
    }));
    list.append(item);
  });
  renderMapRoute();
  coverage();
  renderMetrics();
}
function renderMapRoute() {
  markers.forEach(marker => marker.remove());
  markers = [];
  if (!map || !map.getSource('route')) return;
  const source = map.getSource('route') as GeoJSONSource | undefined;
  source?.setData(draft.points.length < 2 ? { type: 'FeatureCollection', features: [] }
    : { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: greatCircle(draft.points) } });
  draft.points.forEach((point, i) => {
    const button = document.createElement('button');
    button.className = `waypoint ${i === 0 ? 'start' : ''}`;
    button.textContent = String(i + 1);
    button.title = t('pointTitle', { n: i + 1, hint: editing ? t('dragHint') : '' });
    button.setAttribute('aria-label', button.title);
    button.addEventListener('click', event => event.stopPropagation());
    const marker = new maplibregl.Marker({ element: button, draggable: editing }).setLngLat([point.lng, point.lat]).addTo(map!);
    marker.on('dragstart', checkpoint);
    marker.on('dragend', () => {
      const p = marker.getLngLat().wrap();
      if (!isPoint({ lng: p.lng, lat: p.lat })) { notify('Posição fora dos limites cartográficos.', true); renderRoute(); return; }
      draft.points[i] = { lng: p.lng, lat: p.lat }; changedPoints();
    });
    markers.push(marker);
  });
}
function setEditing(value: boolean) {
  editing = value;
  renderEditingLabels();
  markers.forEach(marker => marker.setDraggable(value));
  if (value) closeSidebar();
}
function renderEditingLabels() {
  const value = editing;
  el('edit-route').setAttribute('aria-pressed', String(value));
  el('edit-route').innerHTML = value ? `${icon('check')} ${t('finishMarking')}` : `${icon('plus')} ${t('markPoints')}`;
  el('map').classList.toggle('editing', value);
  el('map-hint').setAttribute('aria-pressed', String(value));
  el('map-hint').innerHTML = value ? `${icon('check')} ${t('activeHint')}` : `${icon('pin')} ${t('mapHint')}`;
  text('edit-help', value ? t('activeHelp') : t('editHelp'));
}
function fitRoute() {
  if (!map || !draft.points.length) return;
  if (draft.points.length === 1) { map.easeTo({ center: [draft.points[0].lng, draft.points[0].lat] }); return; }
  const bounds = new maplibregl.LngLatBounds();
  greatCircle(draft.points).forEach(p => bounds.extend(p));
  map.fitBounds(bounds, { padding: { top: 110, left: 60, right: 60, bottom: 240 }, maxZoom: map.getMaxZoom(), duration: 600 });
}
function coverage() {
  const automaticWarning = el('automatic-warning');
  automaticWarning.hidden = !globalMode && !catalogMode;
  text('automatic-warning-label', t('coverageInfo'));
  text('automatic-warning-text', t('automaticWarning'));
  if (globalMode) {
    el('coverage-warning').hidden = true;
    return;
  }
  if (catalogMode) {
    const center = map?.getCenter().wrap();
    const local = center && activePackage && center.lng >= activePackage.bounds[0] && center.lng <= activePackage.bounds[2]
      && center.lat >= activePackage.bounds[1] && center.lat <= activePackage.bounds[3];
    el('coverage-warning').hidden = !center || Boolean(local) || inCatalog(center.lng, center.lat);
    text('coverage-warning', t('catalogOutside'));
    return;
  }
  const [west, south, east, north] = packageInfo.bounds;
  const outside = (p: Point) => p.lng < west || p.lng > east || p.lat < south || p.lat > north;
  const routeOutside = draft.points.some(outside);
  const center = map?.getCenter().wrap();
  const viewOutside = center && outside({ lng: center.lng, lat: center.lat });
  const warning = el('coverage-warning');
  warning.hidden = !routeOutside && !viewOutside;
  warning.textContent = routeOutside ? t('routeOutside') : center && inCatalog(center.lng, center.lat) ? t('viewOutside') : t('catalogOutside');
}
function catalogInfo() {
  if (!activePackage) return CATALOG_INFO;
  const [w, s, e, n] = CATALOG_INFO.bounds;
  const [pw, ps, pe, pn] = activePackage.bounds;
  return { ...CATALOG_INFO, bounds: [Math.min(w, pw), Math.min(s, ps), Math.max(e, pe), Math.max(n, pn)] as [number, number, number, number] };
}
function addOverlays() {
  if (!map) return;
  const [w, s, e, n] = packageInfo.bounds;
  map.addSource('coverage', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: {
    type: 'Polygon', coordinates: [
      [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]],
      [[w, s], [w, n], [e, n], [e, s], [w, s]],
    ],
  } } });
  if (!catalogMode && !globalMode) map.addLayer({ id: 'outside-map', source: 'coverage', type: 'fill', paint: { 'fill-color': '#758b8f', 'fill-opacity': 0.42 } });
  map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'route-halo', type: 'line', source: 'route', paint: { 'line-color': '#fff8ee', 'line-width': 7, 'line-opacity': 0.85 }, layout: { 'line-join': 'round', 'line-cap': 'round' } });
  map.addLayer({ id: 'route-line', type: 'line', source: 'route', paint: { 'line-color': '#c85c33', 'line-width': 3.5, 'line-dasharray': [2, 1.2] }, layout: { 'line-join': 'round', 'line-cap': 'round' } });
  renderRoute();
}
function applyPackage(pkg: MapPackage) {
  activePackage = pkg;
  packageInfo = pkg;
  catalogMode = false;
  globalMode = false;
  globalPreparing = false;
  globalTiles.stopDownload();
  const reader = new PMTiles(new BlobSource(pkg.blob, `local-${crypto.randomUUID()}`));
  if (activeReader) protocol.tiles.delete(activeReader.source.getKey());
  activeReader = reader;
  protocol.add(reader);
  map?.setMaxZoom(pkg.maxZoom);
  map?.setMinZoom(pkg.minZoom);
  map?.setStyle(mapStyle(`pmtiles://${reader.source.getKey()}`, pkg));
  text('map-region', pkg.name);
  text('header-region', t('region'));
  el('ocean-caption').hidden = false;
  text('map-status', t('mapLoading'));
  const [w, s, e, n] = pkg.bounds;
  const center = map?.getCenter().wrap();
  if (center && (center.lng < w || center.lng > e || center.lat < s || center.lat > n)) {
    map?.fitBounds([[w, s], [e, n]], { padding: 60, maxZoom: Math.min(10.7, pkg.maxZoom), duration: 0 });
  }
  updateOfflineState();
}
function exploreMap() {
  if (!map) return;
  const center = map.getCenter().wrap();
  const bounds = map.getBounds();
  const [w, s, e, n] = packageInfo.bounds;
  const nearCatalog = REGIONAL_MAPS.some(({ bounds: [rw, rs, re, rn] }) =>
    bounds.getEast() >= rw && bounds.getWest() <= re && bounds.getNorth() >= rs && bounds.getSouth() <= rn);
  if (!globalMode && !catalogMode && nearCatalog && (bounds.getWest() < w || bounds.getSouth() < s || bounds.getEast() > e || bounds.getNorth() > n)) {
    catalogMode = true;
    map.setMinZoom(2);
    map.setMaxZoom(14);
    map.setStyle(mapStyle(`pmtiles://${CATALOG_KEY}`, catalogInfo()));
    text('map-region', t('automaticMap'));
    text('header-region', t('automaticMap'));
    text('map-status', t('mapLoading'));
    el('ocean-caption').hidden = true;
  }
  coverage();
  void repo.saveMapView({ center: [center.lng, center.lat], zoom: map.getZoom(), catalog: catalogMode, global: globalMode })
    .catch(error => notify(storageError(error), true));
}
function insidePackage(point: Point) {
  return activePackage && point.lng >= activePackage.bounds[0] && point.lng <= activePackage.bounds[2]
    && point.lat >= activePackage.bounds[1] && point.lat <= activePackage.bounds[3];
}
async function mapForLocation(point: Point, signal: AbortSignal) {
  if (!map) throw new Error(t('deviceMapFailure'));
  signal.throwIfAborted();
  globalTiles.stopDownload();
  let catalogAvailable = inCatalog(point.lng, point.lat);
  if (catalogAvailable && !insidePackage(point)) {
    const region = regionalReaders.find(({ bounds: [w, s, e, n] }) =>
      point.lng >= w && point.lng <= e && point.lat >= s && point.lat <= n);
    if (region) {
      try { await region.reader.getHeader(); }
      catch (error) {
        console.error('Mapa regional indisponível; tentando o mapa global:', error);
        catalogAvailable = false;
      }
      signal.throwIfAborted();
    }
  }
  if (activePackage && insidePackage(point)) {
    if (globalMode) applyPackage(activePackage);
  } else if (catalogAvailable) {
    globalMode = false;
    globalPreparing = false;
    globalTiles.stopDownload();
    if (!catalogMode) {
      catalogMode = true;
      map.setMinZoom(2); map.setMaxZoom(14);
      map.setStyle(mapStyle(`pmtiles://${CATALOG_KEY}`, catalogInfo()));
    }
    text('map-region', t('automaticMap'));
    text('header-region', t('automaticMap'));
    el('ocean-caption').hidden = true;
  } else {
    text('map-status', t('gpsMapLoading'));
    text('global-map-state', t('gpsMapLoading'));
    map.jumpTo({ center: [point.lng, point.lat], zoom: Math.min(12, map.getMaxZoom()) });
    globalMetadataPending = true;
    let source: GlobalSource;
    try { source = await globalTiles.source(signal, true); }
    finally { globalMetadataPending = false; }
    signal.throwIfAborted();
    globalSource = source;
    globalMode = true;
    catalogMode = false;
    globalPreparing = true;
    globalLimitReached = false;
    cartographyFailed = false;
    globalTiles.beginDownload();
    map.setMinZoom(Math.max(2, source.minZoom)); map.setMaxZoom(source.maxZoom);
    map.setStyle(globalMapStyle(source), { diff: false });
    text('map-region', t('globalMap'));
    text('header-region', t('globalMap'));
    text('map-status', t('gpsMapLoading'));
    el('ocean-caption').hidden = true;
  }
  signal.throwIfAborted();
  map.easeTo({ center: [point.lng, point.lat], zoom: Math.min(12, map.getMaxZoom()) });
  coverage();
}
function initMap() {
  try {
    map = new maplibregl.Map({
      container: 'map', center: restoredView?.center ?? [-45.035, -23.51], zoom: restoredView?.zoom ?? 10.7, minZoom: 2, maxZoom: 14,
      style: globalMode && globalSource ? globalMapStyle(globalSource)
        : mapStyle(`pmtiles://${catalogMode ? CATALOG_KEY : regionalUrl}`, catalogMode ? catalogInfo() : packageInfo),
      attributionControl: false, renderWorldCopies: false,
    });
    map.addControl(new maplibregl.ScaleControl({ unit: 'nautical' }), 'bottom-left');
    map.addControl(new maplibregl.AttributionControl({ compact: false }), 'bottom-right');
    map.on('style.load', addOverlays);
    map.on('idle', () => {
      if (globalMetadataPending) { text('map-status', t('gpsMapLoading')); return; }
      text('map-status', cartographyFailed ? 'Cartografia indisponível ou incompleta' : globalMode
        ? t(navigator.onLine ? 'globalOnline' : 'automaticOffline') : catalogMode
        ? t(navigator.onLine ? 'automaticOnline' : 'automaticOffline')
        : activePackage ? 'Mapa salvo no dispositivo' : navigator.onLine ? 'Mapa online · prepare para sair' : t('automaticOffline'));
      updateCacheState();
      if (globalPreparing && !cartographyFailed) {
        globalPreparing = false;
        if (!globalLimitReached) text('global-map-state', t(cacheFailed ? 'globalCacheUnconfirmed' : 'globalOnline'));
      }
    });
    map.on('error', event => {
      cartographyFailed = true;
      globalPreparing = false;
      console.error('Cartografia:', event.error);
      text('map-status', 'Cartografia indisponível ou incompleta');
      notify(event.error.message.includes(t('tileNotCached')) ? t('tileNotCached') : globalMode
        ? t('gpsMapFailure', { error: event.error.message })
        : 'Não foi possível carregar parte do mapa. Confira a conexão ou baixe/importe um pacote completo. Os cálculos continuam disponíveis.', true);
    });
    map.on('movestart', () => { cartographyFailed = false; });
    map.on('moveend', () => {
      coverage();
      clearTimeout(movementTimer);
      movementTimer = setTimeout(exploreMap, 180);
    });
    map.on('click', event => {
      if (el('sidebar').classList.contains('mobile-open')) { closeSidebar(); return; }
      if (!editing) return;
      const target = event.originalEvent.target;
      if (target instanceof Element && target.closest('.waypoint, .gps-marker')) return;
      const p = event.lngLat.wrap();
      const point = { lng: p.lng, lat: p.lat };
      if (!isPoint(point)) { notify('Ponto fora dos limites do mapa.', true); return; }
      checkpoint(); draft.points.push(point); changedPoints();
    });
    if (activePackage) {
      if (catalogMode || globalMode) {
        activeReader = new PMTiles(new BlobSource(activePackage.blob, `local-${crypto.randomUUID()}`));
      } else applyPackage(activePackage);
    }
    el('ocean-caption').hidden = catalogMode || globalMode;
    coverage();
  } catch (error) {
    console.error(error);
    text('map-status', 'Este dispositivo não conseguiu abrir o mapa');
    notify('O mapa exige WebGL. Tente outro navegador ou habilite aceleração gráfica. Rotas salvas e cálculos continuam disponíveis.', true);
  }
}
function renderSaved() {
  text('saved-count', String(savedRoutes.length));
  const container = el('saved-routes');
  container.replaceChildren();
  if (!savedRoutes.length) { container.innerHTML = `<p class="field-help">${t('savedPlaceholder')}</p>`; return; }
  savedRoutes.forEach(route => {
    const row = document.createElement('div');
    row.className = 'saved-route';
    row.innerHTML = `<button class="saved-open"><strong>${html(route.name)}</strong><small>${t('points', { n: route.points.length })} · ${new Date(route.savedAt).toLocaleDateString(locale())}</small></button><button class="icon-button" aria-label="${html(t('deleteLabel', { name: route.name }))}">${icon('trash')}</button>`;
    row.querySelector<HTMLButtonElement>('.saved-open')!.onclick = () => {
      confirmAction('Abrir rota salva?', 'O rascunho atual será substituído. Salve-o antes se quiser mantê-lo.', () => {
        draft = structuredClone(route); currentRouteId = route.id; history = []; departureInvalid = false;
        syncForm(); renderRoute(); fitRoute(); persist(); notify(t('opened', { name: route.name }));
      });
    };
    row.querySelector<HTMLButtonElement>('.icon-button')!.onclick = () => {
      confirmAction(t('deleteRoute'), t('deleteDescription', { name: route.name }), () => {
        void repo.deleteRoute(route.id).then(async () => {
          savedRoutes = await repo.routes();
          if (currentRouteId === route.id) currentRouteId = null;
          renderSaved();
        }).catch(error => notify(storageError(error), true));
      });
    };
    container.append(row);
  });
}
function updateOfflineState() {
  text('shell-state', shellReady ? '✓ Interface pronta para abrir offline' : import.meta.env.DEV ? 'Interface: use a versão publicada para testar offline' : 'Interface: ainda não preparada (aguarde ou recarregue online)');
  text('package-state', activePackage ? t('packageReady', {
    name: activePackage.name === 'Ubatuba e ilhas' ? t('ubatuba') : activePackage.name,
    size: format(activePackage.blob.size / 1048576, 2), min: activePackage.minZoom, max: activePackage.maxZoom,
    date: activePackage.dataDate ? t('dataDate', { date: new Date(activePackage.dataDate).toLocaleDateString(locale()) }) : t('unknownDate'),
  }) : t('packagePending'));
  el<HTMLButtonElement>('download-map').disabled = !!abortDownload || !navigator.onLine;
  text('network-status', navigator.onLine ? 'Online' : 'Sem conexão');
  el('network-status').classList.toggle('offline', !navigator.onLine);
  updateCacheState();
}
function updateCacheState() {
  if (cacheFailed) return;
  void tileCache.usage().then(usage => {
    if (!cacheFailed) text('auto-map-state', t('automaticUsage', { n: usage.count, size: format(usage.bytes / 1048576, 2) }));
  }).catch(cacheError);
}
async function prepare(blob: Blob, name: string, signal: AbortSignal) {
  text('download-state', 'Verificando integridade e compatibilidade…');
  const pkg = await inspectPackage(blob, name, signal);
  signal.throwIfAborted();
  text('download-state', 'Salvando no dispositivo…');
  // Once the atomic commit starts, do not offer cancellation of that transaction.
  el<HTMLButtonElement>('cancel-download').disabled = true;
  await repo.saveMap(pkg);
  locationRequest?.abort();
  el<HTMLButtonElement>('locate').disabled = false;
  applyPackage(pkg);
  text('download-state', 'Mapa salvo. Confira a cobertura e teste sem rede antes de sair.');
  notify('Mapa salvo no dispositivo. A cartografia está preparada para uso offline.');
}
function setPreparation(controller: AbortController | undefined) {
  abortDownload = controller;
  el('download-progress').hidden = !controller;
  el('cancel-download').hidden = !controller;
  el<HTMLButtonElement>('cancel-download').disabled = false;
  el<HTMLInputElement>('map-file').disabled = !!controller;
  el<HTMLButtonElement>('download-map').disabled = !!controller || !navigator.onLine;
  if (!controller) updateOfflineState();
}
function preparationError(error: unknown) {
  if (error instanceof DOMException && error.name === 'AbortError') {
    text('download-state', 'Preparação cancelada. O mapa anterior permanece disponível.');
  } else {
    console.error(error);
    text('download-state', storageError(error));
    notify(storageError(error), true);
  }
}
function closeSidebar() {
  el('sidebar').classList.remove('mobile-open');
  el('mobile-menu').setAttribute('aria-expanded', 'false');
}
function bindEvents() {
  el('dismiss-notification').onclick = () => { el('notification').hidden = true; };
  el('language-select').onchange = () => {
    const value = el<HTMLSelectElement>('language-select').value;
    if (!isLanguage(value)) return;
    setLanguage(value); refreshLanguage();
    void repo.saveLanguage(value).catch(error => notify(t('languageNotSaved', { error: storageError(error) }), true));
  };
  el('zoom-in').onclick = () => { map?.zoomIn(); };
  el('zoom-out').onclick = () => { map?.zoomOut(); };
  el('edit-route').onclick = () => setEditing(!editing);
  el('map-hint').onclick = () => setEditing(!editing);
  el('undo').onclick = () => { const previous = history.pop(); if (previous) { draft.points = previous; changedPoints(); } };
  el('clear-route').onclick = () => confirmAction('Limpar esta rota?', 'Todos os pontos do rascunho serão removidos. Você poderá desfazer esta ação.', () => {
    checkpoint(); draft.points = []; currentRouteId = null; changedPoints();
  });
  el('fit-route').onclick = fitRoute;
  el('route-name').oninput = () => { draft.name = el<HTMLInputElement>('route-name').value; persist(); };
  for (const [id, type, speed] of [['motorboat', 'motorboat', 20], ['sailboat', 'sailboat', 5]] as const) {
    el(id).onclick = () => {
      if (draft.boat.type === type) return;
      const wasSuggested = draft.boat.speedKnots === (draft.boat.type === 'motorboat' ? 20 : 5);
      draft.boat.type = type;
      if (wasSuggested) draft.boat.speedKnots = speed;
      syncForm(); persist();
    };
  }
  el('speed').oninput = () => {
    const input = el<HTMLInputElement>('speed');
    const value = input.valueAsNumber;
    draft.boat.speedKnots = Number.isFinite(value) && value > 0 ? toKnots(value, draft.boat.speedUnit) : null;
    input.setAttribute('aria-invalid', String(draft.boat.speedKnots === null));
    renderMetrics(); persist();
  };
  el('consumption').oninput = () => {
    const value = el<HTMLInputElement>('consumption').valueAsNumber;
    draft.boat.litersPerHour = Number.isFinite(value) && value >= 0 ? toLiters(value, draft.boat.fuelUnit) : null;
    draft.boat.zeroConsumptionConfirmed = false;
    el<HTMLInputElement>('confirm-zero').checked = false;
    el('zero-row').hidden = draft.boat.litersPerHour !== 0;
    renderMetrics(); persist();
  };
  el('reserve').oninput = () => {
    draft.boat.reservePercent = el<HTMLInputElement>('reserve').valueAsNumber;
    renderMetrics();
    if (Number.isFinite(draft.boat.reservePercent) && draft.boat.reservePercent >= 0) persist();
  };
  el('confirm-zero').onchange = () => { draft.boat.zeroConsumptionConfirmed = el<HTMLInputElement>('confirm-zero').checked; renderMetrics(); persist(); };
  el('speed-unit').onchange = () => {
    draft.boat.speedUnit = el<HTMLSelectElement>('speed-unit').value === 'kn' ? 'kn' : 'kmh';
    syncForm(); persist();
  };
  el('fuel-unit').onchange = () => {
    draft.boat.fuelUnit = el<HTMLSelectElement>('fuel-unit').value === 'gal' ? 'gal' : 'l';
    syncForm(); persist();
  };
  el('departure-mode').onchange = () => {
    const scheduled = el<HTMLSelectElement>('departure-mode').value === 'scheduled';
    draft.departure = scheduled ? new Date().toISOString() : null;
    departureInvalid = false; syncForm(); persist();
  };
  el('departure-time').oninput = () => {
    const value = el<HTMLInputElement>('departure-time').value;
    const date = new Date(value);
    departureInvalid = !value || !Number.isFinite(date.getTime());
    if (!departureInvalid) { draft.departure = date.toISOString(); persist(); }
    renderMetrics();
  };
  el('save-route').onclick = () => {
    if (draft.points.length < 2) return;
    const name = draft.name.trim();
    if (!name) { notify('Dê um nome à rota antes de salvar.', true); el('route-name').focus(); return; }
    const route: SavedRoute = { ...structuredClone(draft), name, id: currentRouteId ?? crypto.randomUUID(), savedAt: new Date().toISOString() };
    void repo.saveRoute(route).then(async () => {
      currentRouteId = route.id; savedRoutes = await repo.routes(); renderSaved(); notify(t('saved', { name }));
    }).catch(error => notify(storageError(error), true));
  };
  el('mobile-menu').onclick = () => {
    const open = el('sidebar').classList.toggle('mobile-open');
    el('mobile-menu').setAttribute('aria-expanded', String(open));
  };
  const guide = el<HTMLDialogElement>('guide-dialog');
  const closeGuide = () => guide.close();
  guide.addEventListener('close', () => {
    try { localStorage.setItem(GUIDE_KEY, '1'); } catch { /* guide may show again next visit */ }
  });
  el('guide-open').onclick = () => { guide.showModal(); el('guide-steps').scrollTop = 0; };
  el('guide-open-settings').onclick = () => {
    el<HTMLDialogElement>('settings-dialog').close();
    guide.showModal(); el('guide-steps').scrollTop = 0;
  };
  el('guide-close').onclick = closeGuide;
  el('guide-start').onclick = closeGuide;
  el('settings-open').onclick = () => el<HTMLDialogElement>('settings-dialog').showModal();
  el('trip-toggle').onclick = () => {
    const open = el('trip-details').hidden;
    el('trip-details').hidden = !open;
    el('trip-toggle').setAttribute('aria-expanded', String(open));
  };
  const sizeSelect = el<HTMLSelectElement>('text-size');
  sizeSelect.value = applyTextSize(readTextSize());
  sizeSelect.onchange = () => {
    const size = applyTextSize(sizeSelect.value);
    try { localStorage.setItem(TEXT_SIZE_KEY, size); } catch { /* preference stays for this session */ }
  };
  el('settings-close').onclick = () => el<HTMLDialogElement>('settings-dialog').close();
  el('offline-open').onclick = () => { updateOfflineState(); el<HTMLDialogElement>('offline-dialog').showModal(); };
  el('offline-close').onclick = () => el<HTMLDialogElement>('offline-dialog').close();
  el('settings-close-bottom').onclick = () => el<HTMLDialogElement>('settings-dialog').close();
  el('offline-close-bottom').onclick = () => el<HTMLDialogElement>('offline-dialog').close();
  el('cancel-download').onclick = () => abortDownload?.abort();
  el('download-map').onclick = () => {
    const controller = new AbortController();
    setPreparation(controller);
    text('download-state', 'Baixando mapa completo…');
    el<HTMLProgressElement>('download-progress').value = 0;
    void (async () => {
      const response = await fetch(new URL('maps/ubatuba.json', base), { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error('Manifesto do mapa indisponível.');
      const manifest: unknown = await response.json();
      if (typeof manifest !== 'object' || manifest === null) throw new Error('Manifesto inválido.');
      const m = manifest as Record<string, unknown>;
      if (m.file !== 'ubatuba.pmtiles' || typeof m.bytes !== 'number' || !Number.isSafeInteger(m.bytes) || m.bytes <= 0 || m.bytes > 100 * 1048576
        || typeof m.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(m.sha256)) throw new Error('Manifesto do mapa inválido.');
      const blob = await downloadPackage(new URL('maps/ubatuba.pmtiles', base), m.bytes, m.sha256, controller.signal, progress => {
        el<HTMLProgressElement>('download-progress').value = progress;
        text('download-state', t('downloadingPercent', { n: progress }));
      });
      await prepare(blob, 'Ubatuba e ilhas', controller.signal);
    })().catch(preparationError).finally(() => setPreparation(undefined));
  };
  el('map-file').onchange = () => {
    const input = el<HTMLInputElement>('map-file');
    const file = input.files?.[0];
    input.value = '';
    if (!file || abortDownload) return;
    const controller = new AbortController();
    setPreparation(controller);
    void checkSpace(file.size).then(() => prepare(file, file.name.replace(/\.pmtiles$/i, ''), controller.signal))
      .catch(preparationError).finally(() => setPreparation(undefined));
  };
  el('persist-storage').onclick = () => {
    if (!navigator.storage?.persist) { text('persistence-state', 'Este navegador não oferece a solicitação de armazenamento persistente.'); return; }
    void navigator.storage.persist().then(granted => text('persistence-state', granted
      ? 'Armazenamento persistente concedido. Limpar os dados do site ainda remove seus mapas e rotas.'
      : 'Persistência não concedida pelo navegador. Os dados locais ainda podem ser removidos.'))
      .catch(error => text('persistence-state', storageError(error)));
  };
  el('locate').onclick = () => {
    if (!navigator.geolocation) { text('gps-status', 'Geolocalização indisponível. Planeje marcando pontos manualmente.'); return; }
    text('gps-status', 'Buscando sua localização…');
    locationRequest?.abort();
    const controller = new AbortController();
    locationRequest = controller;
    el<HTMLButtonElement>('locate').disabled = true;
    navigator.geolocation.getCurrentPosition(position => {
      if (controller.signal.aborted) return;
      const { longitude: lng, latitude: lat, accuracy } = position.coords;
      text('gps-status', t('gpsReading', { accuracy: format(accuracy, 0), time: new Date(position.timestamp).toLocaleTimeString(locale()) }));
      if (!isPoint({ lng, lat })) {
        el<HTMLButtonElement>('locate').disabled = false;
        text('gps-status', 'GPS fora dos limites cartográficos. Use planejamento manual.'); return;
      }
      gpsMarker?.remove();
      if (map) {
        const element = document.createElement('div');
        element.className = 'gps-marker'; element.title = t('gpsTitle', { n: Math.round(accuracy) });
        gpsMarker = new maplibregl.Marker({ element }).setLngLat([lng, lat]).addTo(map);
      }
      void mapForLocation({ lng, lat }, controller.signal).catch(error => {
        if (controller.signal.aborted) return;
        cartographyFailed = true;
        globalPreparing = false;
        console.error('Mapa da localização:', error);
        text('map-status', t('mapIncomplete'));
        text('global-map-state', storageError(error));
        notify(t('gpsMapFailure', { error: storageError(error) }), true);
      }).finally(() => {
        if (locationRequest === controller) el<HTMLButtonElement>('locate').disabled = false;
      });
    }, error => {
      if (controller.signal.aborted) return;
      el<HTMLButtonElement>('locate').disabled = false;
      const reason = error.code === 1 ? 'Permissão de localização negada.' : error.code === 3 ? 'A localização demorou demais.' : 'A posição não está disponível.';
      text('gps-status', t('manualPlanning', { reason: translateSource(reason) }));
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  };
  window.addEventListener('online', updateOfflineState);
  window.addEventListener('offline', updateOfflineState);
  window.setInterval(() => { if (!draft.departure) renderMetrics(); }, 30000);
}
async function initOffline() {
  if (import.meta.env.DEV || !('serviceWorker' in navigator)) { updateOfflineState(); return; }
  try {
    const registration = await navigator.serviceWorker.register(new URL('sw.js', base), { scope: base.pathname });
    const installing = registration.installing ?? registration.waiting;
    if (installing && installing.state !== 'activated') {
      await new Promise<void>((resolve, reject) => {
        installing.addEventListener('statechange', () => {
          if (installing.state === 'activated') resolve();
          if (installing.state === 'redundant') reject(new Error('A preparação da interface foi interrompida.'));
        });
      });
    }
    await navigator.serviceWorker.ready;
    shellReady = true; updateOfflineState();
  } catch (error) {
    console.error(error);
    text('shell-state', 'Interface não preparada. Reabra por HTTPS e confira a conexão.');
    notify('Não foi possível preparar a interface offline. Use HTTPS (ou localhost) e recarregue online.', true);
  }
}
async function start() {
  bindEvents();
  const reads = await Promise.allSettled([repo.draft(), repo.routes(), repo.map(), repo.language(), repo.mapView()]);
  if (reads[3].status === 'fulfilled' && reads[3].value) setLanguage(reads[3].value);
  if (reads[0].status === 'fulfilled' && reads[0].value) draft = reads[0].value;
  if (reads[1].status === 'fulfilled') savedRoutes = reads[1].value;
  if (reads[2].status === 'fulfilled' && reads[2].value) {
    try {
      activePackage = await inspectPackage(reads[2].value.blob, reads[2].value.name);
    } catch (error) { notify(storageError(error), true); }
  }
  if (reads[4].status === 'fulfilled' && reads[4].value) {
    restoredView = reads[4].value;
    catalogMode = restoredView.catalog;
    if (restoredView.global) {
      try {
        globalSource = await globalTiles.source(new AbortController().signal);
        globalMode = true;
        text('global-map-state', t('globalReopened'));
      } catch (error) {
        cartographyFailed = true;
        notify(t('gpsMapFailure', { error: storageError(error) }), true);
      }
    }
  }
  const errors = reads.filter(result => result.status === 'rejected').map(result => storageError(result.reason));
  if (errors.length) notify(errors.join(' '), true);
  syncForm(); refreshLanguage(); initMap();
  if (!readGuideSeen()) el<HTMLDialogElement>('guide-dialog').showModal();
  void initOffline();
}
void start().catch(error => { console.error(error); notify(t('startFailure', { error: storageError(error) }), true); });
