import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { loadYmaps } from '../lib/ymaps';
import { Icon } from './Icon';

type Coordinates = { lat: number; lng: number };
export type MapStatus = 'loading' | 'ready' | 'error';

export interface MapPin {
  id: string;
  lat: number;
  lng: number;
  label: string;
  active?: boolean;
}

export interface MapHandle {
  getCenter: () => Coordinates | null;
  flyTo: (lat: number, lng: number, zoom?: number, duration?: number) => Promise<boolean>;
  /** Прерывает текущий перелёт камеры, чтобы можно было сразу перейти к обзору. */
  cancelFlight: () => void;
  fitAll: (points: Array<{ lat: number; lng: number }>, duration?: number) => void;
}

interface MapCanvasProps {
  initialCenter: { lat: number; lng: number };
  initialZoom: number;
  pins: MapPin[];
  showControls: boolean;
  onStatus: (status: MapStatus) => void;
  onMapClick?: (coords: { lat: number; lng: number }) => void;
  onPinClick?: (id: string) => void;
  ref?: Ref<MapHandle>;
}

/** Размеры пина — должны совпадать с CSS и iconImageOffset. */
const PIN_W = 40;
const PIN_H = 42;
/** 3px на округление проекции: веер только если иконка целиком под другой. */
const PIN_COVER_TOL = 3;

type PinItem = { pin: MapPin; px: number; py: number };
type PinAabb = { left: number; right: number; top: number; bottom: number };
type PinFan = { angle: number; x: number; y: number; z: number; clickId: string; interactive: boolean };

function pinAabb(px: number, py: number): PinAabb {
  return {
    left: px - PIN_W / 2,
    right: px + PIN_W / 2,
    top: py - PIN_H,
    bottom: py,
  };
}

function rotatedPinAabb(originPx: number, originPy: number, angleDeg: number): PinAabb {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corners: Array<[number, number]> = [
    [originPx - PIN_W / 2, originPy - PIN_H],
    [originPx + PIN_W / 2, originPy - PIN_H],
    [originPx + PIN_W / 2, originPy],
    [originPx - PIN_W / 2, originPy],
  ];
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const [x, y] of corners) {
    const dx = x - originPx;
    const dy = y - originPy;
    const rx = originPx + dx * cos - dy * sin;
    const ry = originPy + dx * sin + dy * cos;
    left = Math.min(left, rx);
    right = Math.max(right, rx);
    top = Math.min(top, ry);
    bottom = Math.max(bottom, ry);
  }
  return { left, right, top, bottom };
}

function aabbFullyContains(outer: PinAabb, inner: PinAabb): boolean {
  return (
    inner.left >= outer.left - PIN_COVER_TOL &&
    inner.right <= outer.right + PIN_COVER_TOL &&
    inner.top >= outer.top - PIN_COVER_TOL &&
    inner.bottom <= outer.bottom + PIN_COVER_TOL
  );
}

function pinFullyCovers(
  origin: { px: number; py: number },
  angleDeg: number,
  other: { px: number; py: number },
): boolean {
  return aabbFullyContains(rotatedPinAabb(origin.px, origin.py, angleDeg), pinAabb(other.px, other.py));
}

/** Ровный разворот вокруг одной нижней точки. */
function fanAngles(count: number): number[] {
  if (count <= 1) return [0];
  const max = Math.min(26, 11 + (count - 2) * 3);
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1);
    return Math.round((-max + t * 2 * max) * 10) / 10;
  });
}

function clusterCentroid(cluster: PinItem[]): { px: number; py: number } {
  let px = 0;
  let py = 0;
  for (const item of cluster) {
    px += item.px;
    py += item.py;
  }
  return { px: px / cluster.length, py: py / cluster.length };
}

function collectGroups(items: PinItem[], parent: number[]): PinItem[][] {
  const groups = new Map<number, PinItem[]>();
  items.forEach((item, index) => {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    const group = groups.get(root);
    if (group) group.push(item);
    else groups.set(root, [item]);
  });
  return [...groups.values()];
}

function computePinFans(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  map: any,
  pins: MapPin[],
): Map<string, PinFan> {
  const offsets = new Map<string, PinFan>();
  if (pins.length === 0) return offsets;
  try {
    const zoom = Number(map.getZoom?.() ?? 10);
    const projection = map.options.get('projection');
    const items = pins.map((pin) => {
      const [px, py] = projection.toGlobalPixels([pin.lat, pin.lng], zoom) as [number, number];
      return { pin, px, py };
    });
    const parent = items.map((_, index) => index);
    const find = (index: number): number => {
      if (parent[index] !== index) parent[index] = find(parent[index]);
      return parent[index];
    };
    const unite = (a: number, b: number) => {
      const rootA = find(a);
      const rootB = find(b);
      if (rootA !== rootB) parent[rootB] = rootA;
    };
    const indexById = new Map(items.map((item, index) => [item.pin.id, index]));

    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        // У двух одинаковых значков без поворота достаточно сравнить центры.
        if (Math.abs(items[i].px - items[j].px) <= PIN_COVER_TOL &&
            Math.abs(items[i].py - items[j].py) <= PIN_COVER_TOL) {
          unite(i, j);
        }
      }
    }

    let grew = true;
    for (let step = 0; grew && step < items.length; step++) {
      grew = false;
      const groups = collectGroups(items, parent);
      for (const cluster of groups) {
        if (cluster.length < 2) continue;
        cluster.sort((a, b) => Number(a.pin.label) - Number(b.pin.label));
        const origin = clusterCentroid(cluster);
        const angles = fanAngles(cluster.length);
        const inFan = new Set(cluster.map((item) => item.pin.id));
        for (const other of items) {
          if (inFan.has(other.pin.id)) continue;
          const covered = cluster.some((_, index) => pinFullyCovers(origin, angles[index] ?? 0, other));
          if (!covered) continue;
          const from = indexById.get(cluster[0].pin.id);
          const to = indexById.get(other.pin.id);
          if (from === undefined || to === undefined) continue;
          unite(from, to);
          grew = true;
        }
      }
    }

    for (const cluster of collectGroups(items, parent)) {
      cluster.sort((a, b) => Number(a.pin.label) - Number(b.pin.label));
      const fanned = cluster.length > 1;
      const origin = fanned ? clusterCentroid(cluster) : cluster[0];
      const angles = fanned ? fanAngles(cluster.length) : [0];
      const topPin = (cluster.find(({ pin }) => pin.active) ?? cluster[cluster.length - 1]).pin;
      cluster.forEach((item, index) => {
        const isTop = !fanned || item.pin.id === topPin?.id;
        offsets.set(item.pin.id, {
          angle: angles[index] ?? 0,
          x: fanned ? origin.px - item.px : 0,
          y: fanned ? origin.py - item.py : 0,
          z: item.pin.active ? 1400 : isTop ? 1200 + index : 900 + index,
          clickId: fanned && topPin ? topPin.id : item.pin.id,
          interactive: isTop,
        });
      });
    }
  } catch {
    for (const pin of pins) {
      offsets.set(pin.id, { angle: 0, x: 0, y: 0, z: 1000, clickId: pin.id, interactive: true });
    }
  }
  return offsets;
}

function motionDuration(ms: number) {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
}

/** Телефон или планшет: карта двигается пальцами, колёсика нет. */
function isTouchScreen() {
  return window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(hover: none)').matches;
}

type MapCenter = [number, number];
const CAMERA_EASING = 'ease-in-out';

/**
 * Темп перелётов. Дальний перелёт идёт в три этапа, как раньше:
 * отдаление → пауза → переезд → пауза → приближение.
 * Длительности ниже — для duration по умолчанию (FLIGHT.baseMs);
 * другой duration ускоряет или замедляет весь перелёт пропорционально.
 */
const FLIGHT = {
  baseMs: 1400,
  /** Отдаление и приближение: чем больше уровней масштаба, тем дольше. */
  zoomMs: { min: 1300, max: 1900, perLevel: 90 },
  /** Переезд на отдалённой карте. */
  panMs: { min: 1200, max: 1700, perScreen: 500 },
  /** Короткий переезд без отдаления. */
  nearMs: { min: 1100, max: 1700 },
  /** Пауза между этапами и сколько дольше неё можно ждать тайлы. */
  pauseMs: 450,
  tilesMs: 1400,
  /** Поля вокруг цели на отдалённой карте: сверху и снизу панели интерфейса. */
  marginX: 48,
  marginY: 110,
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function projectedDistance(map: any, from: MapCenter, to: MapCenter, zoom: number) {
  const projection = map.options.get('projection');
  const start = projection.toGlobalPixels(from, zoom) as MapCenter;
  const end = projection.toGlobalPixels(to, zoom) as MapCenter;
  const worldWidth = 256 * 2 ** zoom;
  // Карта повторяется по горизонтали. Через 180° едем коротким путём.
  const dx = Math.abs(end[0] - start[0]) % worldWidth;
  return { x: Math.min(dx, worldWidth - dx), y: Math.abs(end[1] - start[1]) };
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (ms <= 0 || signal.aborted) return resolve();
    const timer = window.setTimeout(done, ms);
    function done() {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Один этап движения камеры. Промис Яндекса иногда выполняется раньше,
 * чем закончилась анимация, поэтому ждём не меньше её длительности.
 */
async function animate(move: () => PromiseLike<unknown>, ms: number, signal: AbortSignal) {
  if (signal.aborted) return false;
  let ok = true;
  const moved = Promise.resolve()
    .then(move)
    .then(() => undefined, () => { ok = false; });
  await Promise.all([moved, sleep(ms, signal)]);
  return ok && !signal.aborted;
}

// У стандартной карты слой может находиться внутри группы слоёв.
function baseLayer(node: any): any {
  if (!node) return null;
  if (node.getTileStatus) return node;
  let found = null;
  node.each?.((child: unknown) => { found ??= baseLayer(child); });
  return found;
}

function waitForTiles(map: any, signal: AbortSignal, maxWait: number) {
  const layer = baseLayer(map.layers);
  if (!layer || signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timeout = window.setTimeout(finish, maxWait);
    const frame = requestAnimationFrame(check);
    function finish() {
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
      layer.events.remove('tileloadchange', check);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    function check() {
      try {
        const { readyTileNumber, totalTileNumber } = layer.getTileStatus();
        if (totalTileNumber && readyTileNumber >= totalTileNumber) finish();
      } catch {
        finish();
      }
    }
    signal.addEventListener('abort', finish, { once: true });
    layer.events.add('tileloadchange', check);
  });
}

/** Пауза между этапами перелёта: не короче minMs, пока догружаются тайлы. */
async function pauseForTiles(map: any, minMs: number, signal: AbortSignal) {
  await Promise.all([sleep(minMs, signal), waitForTiles(map, signal, Math.max(minMs, FLIGHT.tilesMs))]);
  return !signal.aborted;
}

/* ============ Метки ============
 * Сердечко рисуется в картинку один раз. Во время щипка и перелёта карта
 * двигает готовые картинки, а не перерисовывает SVG и текст в каждом кадре:
 * на телефоне это главная разница между плавным и рваным зумом.
 */

const PIN_PATH = 'M20 37 C20 37 5 25.5 5 15.5 C5 9.5 9.5 5 15.5 5 C18.5 5 20.5 7 20 9.5 C19.5 7 21.5 5 24.5 5 C30.5 5 35 9.5 35 15.5 C35 25.5 20 37 20 37 Z';
const PIN_FONT = '800 12px "Manrope Variable", system-ui, -apple-system, sans-serif';
const PIN_DIGITS = '0123456789';
/** Точка на карте — низ значка; вокруг неё же поворачивается веер. */
const PIN_ORIGIN: MapCenter = [PIN_W / 2, PIN_H];
/** Зона нажатия верхней метки, шире самого сердечка. */
const PIN_HIT = { width: 72, height: 56 };
const PIN_ACTIVE_SCALE = 1.16;

type PinIcon = {
  href: string;
  size: [number, number];
  offset: [number, number];
  hit: [MapCenter, MapCenter];
};

const pinIcons = new Map<string, PinIcon>();

function pinFontReady() {
  try {
    return !document.fonts || document.fonts.check(PIN_FONT, PIN_DIGITS);
  } catch {
    return true;
  }
}

/** Габариты точек после поворота веера, относительно точки на карте. */
function fanBox(points: MapCenter[], fan: PinFan) {
  const rad = (fan.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [x, y] of points) {
    const px = fan.x + x * cos - y * sin;
    const py = fan.y + x * sin + y * cos;
    left = Math.min(left, px);
    right = Math.max(right, px);
    top = Math.min(top, py);
    bottom = Math.max(bottom, py);
  }
  return { left, top, right, bottom };
}

function cssColor(name: string, fallback: string) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function pinIcon(label: string, active: boolean, fan: PinFan, fontReady: boolean): PinIcon {
  const ratio = Math.min(3, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
  const key = `${label}|${active ? 1 : 0}|${fan.angle}|${fan.x.toFixed(1)}|${fan.y.toFixed(1)}|${ratio}|${fontReady ? 1 : 0}`;
  const cached = pinIcons.get(key);
  if (cached) return cached;

  const [ox, oy] = PIN_ORIGIN;
  // Сердечко с обводкой, увеличение активной метки и тень — с запасом в 2px.
  const box = fanBox([[-2 - ox, -2 - oy], [PIN_W + 2 - ox, -2 - oy], [PIN_W + 2 - ox, 48 - oy], [-2 - ox, 48 - oy]], fan);
  const left = Math.floor(box.left);
  const top = Math.floor(box.top);
  const width = Math.ceil(box.right) - left;
  const height = Math.ceil(box.bottom) - top;

  const canvas = document.createElement('canvas');
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.scale(ratio, ratio);
    // Начало координат — точка на карте, дальше как в CSS: translate(fan) rotate(angle).
    ctx.translate(-left + fan.x, -top + fan.y);
    ctx.rotate((fan.angle * Math.PI) / 180);
    ctx.translate(-ox, -oy);

    ctx.save();
    if (active) {
      ctx.translate(PIN_W / 2, PIN_H / 2);
      ctx.scale(PIN_ACTIVE_SCALE, PIN_ACTIVE_SCALE);
      ctx.translate(-PIN_W / 2, -PIN_H / 2);
    }
    const heart = new Path2D(PIN_PATH);
    ctx.fillStyle = cssColor('--terra', '#c74a30');
    ctx.fill(heart);
    ctx.lineWidth = 2.2;
    ctx.miterLimit = 4;
    ctx.strokeStyle = '#fff7ec';
    ctx.stroke(heart);

    ctx.font = PIN_FONT;
    ctx.fillStyle = '#fff7ec';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    // Как у строки с line-height: 1 по центру на 44% высоты сердечка.
    const metrics = ctx.measureText(label);
    const ascent = metrics.fontBoundingBoxAscent || 12 * 0.95;
    const descent = metrics.fontBoundingBoxDescent || 12 * 0.25;
    ctx.fillText(label, PIN_W / 2, PIN_H * 0.44 + (ascent - descent) / 2);
    ctx.restore();

    // Мягкая тень под остриём.
    ctx.beginPath();
    if (active) ctx.ellipse(PIN_W / 2, PIN_H - 1.5, 11, 3.5, 0, 0, Math.PI * 2);
    else ctx.ellipse(PIN_W / 2, PIN_H - 1, 9, 3, 0, 0, Math.PI * 2);
    ctx.fillStyle = active ? 'rgba(60, 35, 15, 0.19)' : 'rgba(60, 35, 15, 0.16)';
    ctx.fill();
  }

  const hit = fanBox([
    [-PIN_HIT.width / 2, -PIN_HIT.height],
    [PIN_HIT.width / 2, -PIN_HIT.height],
    [PIN_HIT.width / 2, 0],
    [-PIN_HIT.width / 2, 0],
  ], fan);
  const icon: PinIcon = {
    href: canvas.toDataURL('image/png'),
    size: [width, height],
    offset: [left, top],
    hit: [[hit.left, hit.top], [hit.right, hit.bottom]],
  };
  pinIcons.set(key, icon);
  return icon;
}

export function MapCanvas({
  initialCenter,
  initialZoom,
  pins,
  showControls,
  onStatus,
  onMapClick,
  onPinClick,
  ref,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ymapsRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const placemarksRef = useRef<Map<string, any>>(new Map());
  /** Последние отрисованные данные пина — чтобы не трогать DOM зря во время анимации. */
  const pinStateRef = useRef<Map<string, string>>(new Map());
  /** Клик по любому сердечку веера → id верхней (видимая цифра). */
  const pinClickAliasRef = useRef<Map<string, string>>(new Map());
  const flight = useRef<AbortController | null>(null);

  const [status, setStatus] = useState<MapStatus>('loading');
  /** Шрифт цифр на метках: пока он грузится, метки рисуются системным. */
  const [fontReady, setFontReady] = useState(pinFontReady);
  const [attempt, setAttempt] = useState(0);
  const ready = status === 'ready';
  const initialView = useRef({ initialCenter, initialZoom });
  useEffect(() => onStatus(status), [onStatus, status]);

  const mapClickRef = useRef(onMapClick);
  const pinClickRef = useRef(onPinClick);
  useEffect(() => {
    mapClickRef.current = onMapClick;
    pinClickRef.current = onPinClick;
  }, [onMapClick, onPinClick]);
  const lastPinClickAtRef = useRef(0);

  useEffect(() => {
    if (fontReady) return;
    let alive = true;
    const done = () => { if (alive) setFontReady(true); };
    document.fonts.load(PIN_FONT, PIN_DIGITS).then(done, done);
    return () => { alive = false; };
  }, [fontReady]);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let map: any = null;
    const container = containerRef.current;
    if (!container) return;

    const placemarks = placemarksRef.current;
    const pinState = pinStateRef.current;
    loadYmaps()
      .then((ymaps) => {
        if (cancelled || !containerRef.current) return;
        ymapsRef.current = ymaps;

        const { initialCenter, initialZoom } = initialView.current;
        const touch = isTouchScreen();

        map = new ymaps.Map(
          containerRef.current,
          {
            center: [initialCenter.lat, initialCenter.lng],
            zoom: initialZoom,
            controls: [],
            // На телефоне только палец: обработчик колёсика мешает щипку.
            behaviors: touch ? ['drag', 'multiTouch'] : ['drag', 'multiTouch', 'scrollZoom'],
          },
          {
            suppressMapOpenBlock: true,
            // Дальний перелёт отдаляет карту больше чем на 10 уровней одной анимацией.
            maxAnimationZoomDifference: 23,
            // MultiTouch сравнивает каждый шаг с предыдущим. При медленном
            // щипке порог отбрасывал всю серию мелких изменений масштаба.
            // Частоту API читает при подключении поведения, ещё в конструкторе.
            multiTouchScaleTremor: 0,
            multiTouchTremor: 0,
            multiTouchActionsPerSecond: 120,
            avoidFractionalZoom: false,
            yandexMapDisablePoiInteractivity: true,
          },
        );

        // Жесты, инерция и дробный масштаб остаются под управлением API.
        // Двойное нажатие в редакторе зарезервировано для новой точки.
        const DOUBLE_TAP_MS = 320;
        const DOUBLE_TAP_PX = 28;
        let lastTap = { time: 0, x: 0, y: 0 };

        let lastAdded = 0;
        const emitCoords = (coords: number[]) => {
          const now = Date.now();
          if (now - lastAdded < 400 || now - lastPinClickAtRef.current < 500) return;
          if (coords && mapClickRef.current) {
            lastAdded = now;
            mapClickRef.current({ lat: coords[0], lng: coords[1] });
          }
        };

        // Десктоп: двойной клик
        map.events.add('dblclick', (event: { get: (name: string) => number[] }) => {
          emitCoords(event.get('coords'));
          lastTap.time = 0;
        });

        // Телефон / Telegram: два быстрых тапа в одном месте
        map.events.add(
          'click',
          (event: { get: (name: string) => number[] }) => {
            if (!mapClickRef.current) return;
            if (Date.now() - lastPinClickAtRef.current < 500) return;
            const coords = event.get('coords');
            const pixel = event.get('pixel') ?? event.get('position');
            if (!coords || !pixel) return;

            const now = Date.now();
            const dx = pixel[0] - lastTap.x;
            const dy = pixel[1] - lastTap.y;
            const isDouble =
              now - lastTap.time < DOUBLE_TAP_MS &&
              dx * dx + dy * dy < DOUBLE_TAP_PX * DOUBLE_TAP_PX;

            if (isDouble) {
              emitCoords(coords);
              lastTap.time = 0;
            } else {
              lastTap = { time: now, x: pixel[0], y: pixel[1] };
            }
          },
        );

        mapRef.current = map;
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });

    // Изменение размера окна и ResizeObserver часто приходят одновременно.
    // Единственный замер за кадр и только при реальном изменении контейнера.
    let frame = 0;
    const scheduleResize = () => {
      if (!map || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const [width, height] = map.container.getSize();
        if (width !== container.clientWidth || height !== container.clientHeight) {
          map.container.fitToViewport();
        }
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleResize);
    if (observer) observer.observe(container);
    else window.addEventListener('resize', scheduleResize);

    return () => {
      cancelled = true;
      cancelFlight();
      observer?.disconnect();
      window.removeEventListener('resize', scheduleResize);
      cancelAnimationFrame(frame);
      placemarks.clear();
      pinState.clear();
      map?.destroy();
      container.replaceChildren();
      mapRef.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    const map = mapRef.current;
    const ymaps = ymapsRef.current;
    if (!map || !ymaps || !ready) return;

    const existing = placemarksRef.current;
    const wanted = new Map(pins.map((pin) => [pin.id, pin]));
    const drawn = pinStateRef.current;

    for (const [id, placemark] of [...existing]) {
      if (!wanted.has(id)) {
        map.geoObjects.remove(placemark);
        existing.delete(id);
        drawn.delete(id);
      }
    }

    const applyPins = () => {
      const fans = computePinFans(map, pins);
      const aliases = pinClickAliasRef.current;
      aliases.clear();
      pins.forEach((pin) => {
        let placemark = existing.get(pin.id);
        const fan = fans.get(pin.id) ?? { angle: 0, x: 0, y: 0, z: 1000, clickId: pin.id, interactive: true };
        aliases.set(pin.id, fan.clickId);
        const icon = pinIcon(pin.label, Boolean(pin.active), fan, fontReady);
        const signature = `${pin.lat}|${pin.lng}|${fan.z}|${fan.interactive}`;
        const options = {
          iconLayout: 'default#image',
          iconImageHref: icon.href,
          iconImageSize: icon.size,
          iconImageOffset: icon.offset,
          iconShape: { type: 'Rectangle', coordinates: icon.hit },
          cursor: fan.interactive ? 'pointer' : 'default',
          zIndex: fan.z,
          zIndexHover: fan.z,
          // Яндекс проверяет попадание в метку по середине щипка.
          // geoObject оставляет тап метке и пропускает жесты к карте.
          interactivityModel: fan.interactive ? 'default#geoObject' : 'default#silent',
        };

        if (!placemark) {
          placemark = new ymaps.Placemark([pin.lat, pin.lng], {}, {
            ...options,
            hasBalloon: false,
            hasHint: false,
          });
          const ownId = pin.id;
          // Двойной тап по метке не должен добавлять новое место под ней.
          placemark.events.add('dblclick', (event: { stopPropagation: () => void }) => {
            event.stopPropagation();
          });
          placemark.events.add('click', (event: { stopPropagation: () => void }) => {
            event.stopPropagation();
            lastPinClickAtRef.current = Date.now();
            const target = pinClickAliasRef.current.get(ownId) ?? ownId;
            pinClickRef.current?.(target);
          });
          map.geoObjects.add(placemark);
          existing.set(pin.id, placemark);
        } else if (drawn.get(pin.id) !== signature || placemark.options.get('iconImageHref') !== icon.href) {
          placemark.geometry.setCoordinates([pin.lat, pin.lng]);
          placemark.options.set(options);
        }

        drawn.set(pin.id, signature);
      });
    };

    applyPins();
    let drawnZoom = map.getZoom();
    let settleTimer = 0;
    const cancelSettle = () => window.clearTimeout(settleTimer);
    const settleFan = () => {
      cancelSettle();
      // Сдвиг карты не меняет расстояния между метками.
      if (map.getZoom() === drawnZoom || pins.length < 2) return;
      settleTimer = window.setTimeout(() => {
        drawnZoom = map.getZoom();
        applyPins();
      }, 250);
    };

    map.events.add('actionbegin', cancelSettle);
    map.events.add('actionend', settleFan);
    return () => {
      cancelSettle();
      map.events.remove('actionbegin', cancelSettle);
      map.events.remove('actionend', settleFan);
    };
  }, [pins, ready, fontReady]);

  function cancelFlight() {
    flight.current?.abort();
    flight.current = null;
    mapRef.current?.action.stop();
  }

  /** Запускает движение камеры. Новое движение или касание карты прерывает текущее. */
  async function moveCamera(move: (signal: AbortSignal) => Promise<boolean>) {
    cancelFlight();
    const controller = new AbortController();
    flight.current = controller;
    try {
      return (await move(controller.signal)) && !controller.signal.aborted;
    } catch {
      return false;
    } finally {
      if (flight.current === controller) flight.current = null;
    }
  }

  function flyTo(lat: number, lng: number, zoom = 15, duration = FLIGHT.baseMs) {
    const map = mapRef.current;
    if (!map) return Promise.resolve(false);

    return moveCamera(async (signal) => {
      const target: MapCenter = [lat, lng];
      const start: MapCenter = map.getCenter();
      const startZoom: number = map.getZoom();
      const pace = motionDuration(duration) / FLIGHT.baseMs;
      if (!pace) return animate(() => map.setCenter(target, zoom), 0, signal);

      const ms = (value: number) => Math.round(value * pace);
      const zoomMs = (levels: number) => ms(clamp(
        FLIGHT.zoomMs.min + FLIGHT.zoomMs.perLevel * (levels - 3), FLIGHT.zoomMs.min, FLIGHT.zoomMs.max,
      ));
      const camera = (time: number) => ({ duration: time, timingFunction: CAMERA_EASING });

      const [width, height] = map.container.getSize() as [number, number];
      const levels = Math.abs(startZoom - zoom);
      const gap = projectedDistance(map, start, target, Math.min(startZoom, zoom));
      if (Math.hypot(gap.x, gap.y) < 1 && levels < 0.01) return true;

      // Рядом: один плавный переезд без отдаления.
      const screens = Math.max(gap.x / Math.max(width, 1), gap.y / Math.max(height, 1));
      if (screens <= 1.2 && levels <= 3) {
        const time = ms(clamp(
          FLIGHT.nearMs.min + 400 * screens + 100 * levels, FLIGHT.nearMs.min, FLIGHT.nearMs.max,
        ));
        return animate(() => levels < 0.01
          ? map.panTo(target, { ...camera(time), flying: false, safe: false })
          : map.setCenter(target, zoom, camera(time)), time, signal);
      }

      // Далеко. 1) Отдаляемся над местом отправления, пока цель не окажется на экране.
      const startGap = projectedDistance(map, start, target, startZoom);
      const fit = startZoom + Math.log2(Math.min(
        Math.max(width / 2 - FLIGHT.marginX, 40) / Math.max(startGap.x, 1),
        Math.max(height / 2 - FLIGHT.marginY, 40) / Math.max(startGap.y, 1),
      ));
      let wideZoom = Math.max(1, Math.min(Math.floor(fit), zoom));
      if (wideZoom > startZoom - 0.75) wideZoom = startZoom;
      if (wideZoom < startZoom) {
        const time = zoomMs(startZoom - wideZoom);
        if (!await animate(() => map.setCenter(start, wideZoom, camera(time)), time, signal)) return false;
        if (!await pauseForTiles(map, ms(FLIGHT.pauseMs), signal)) return false;
      }

      // 2) Переезжаем к цели на отдалённой карте.
      const wideGap = projectedDistance(map, start, target, wideZoom);
      if (Math.hypot(wideGap.x, wideGap.y) >= 1) {
        const panScreens = Math.max(wideGap.x / Math.max(width, 1), wideGap.y / Math.max(height, 1));
        const time = ms(clamp(
          FLIGHT.panMs.min + FLIGHT.panMs.perScreen * panScreens, FLIGHT.panMs.min, FLIGHT.panMs.max,
        ));
        const panned = await animate(
          () => map.panTo(target, { ...camera(time), flying: false, safe: false }), time, signal,
        );
        if (!panned) return false;
        if (!await pauseForTiles(map, ms(FLIGHT.pauseMs), signal)) return false;
      }

      // 3) Приближаемся к месту.
      if (Math.abs(zoom - wideZoom) >= 0.01) {
        const time = zoomMs(Math.abs(zoom - wideZoom));
        if (!await animate(() => map.setCenter(target, zoom, camera(time)), time, signal)) return false;
      }
      // Улицы успевают прорисоваться до того, как откроется карточка.
      return pauseForTiles(map, ms(250), signal);
    });
  }

  function fitAll(points: Coordinates[], duration = 1500) {
    const map = mapRef.current;
    if (!map || !points.length) return;
    const first = points[0];
    if (points.every(p => p.lat === first.lat && p.lng === first.lng)) {
      void flyTo(first.lat, first.lng, 15, duration);
      return;
    }
    const bounds = ymapsRef.current.util.bounds.fromPoints(points.map(p => [p.lat, p.lng]));
    const [, height] = map.container.getSize();
    const margin = Math.min(140, Math.floor(height * 0.3));
    const time = motionDuration(duration);
    void moveCamera(signal => animate(() => map.setBounds(bounds, {
      duration: time, timingFunction: CAMERA_EASING, zoomMargin: [margin, 72, margin, 42],
    }), time, signal));
  }

  function zoomBy(step: number) {
    const map = mapRef.current;
    if (!map) return;
    cancelFlight();
    const zoom = Math.round(map.getZoom()) + step;
    map.setZoom(Math.max(1, Math.min(19, zoom)), { duration: motionDuration(240) });
  }

  useImperativeHandle(ref, () => ({
    getCenter() {
      const map = mapRef.current;
      if (!map) return null;
      const [lat, lng] = map.getCenter();
      return { lat, lng };
    },
    cancelFlight,
    fitAll,
    flyTo,
  }), []);

  return (
    <div className="map-canvas">
      <div ref={containerRef} className="map-canvas__map"
        onPointerDownCapture={() => { if (flight.current) cancelFlight(); }}
        onWheelCapture={() => { if (flight.current) cancelFlight(); }}
      />
      {status === 'loading' && <div className="map-canvas__loading" role="status">Загружаем карту…</div>}
      {status === 'error' && (
        <div className="map-canvas__error" role="alert">
          <p>Карта не загрузилась</p>
          <span>Проверьте подключение к интернету и попробуйте ещё раз.</span>
          <button type="button" className="btn btn--ghost" onClick={() => {
            setStatus('loading');
            setAttempt(value => value + 1);
          }}>Повторить</button>
        </div>
      )}
      {ready && showControls && (
        <div className="map-tools">
          <div className="map-tools__zoom">
            <button type="button" onClick={() => zoomBy(1)} aria-label="Приблизить"><Icon name="plus" /></button>
            <button type="button" onClick={() => zoomBy(-1)} aria-label="Отдалить"><Icon name="minus" /></button>
          </div>
          {pins.length > 0 && (
            <button type="button" onClick={() => fitAll(pins)} aria-label="Показать все места">
              <Icon name="fit" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
