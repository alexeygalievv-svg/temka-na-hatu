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

/** Расстояние между точками в глобальных пикселях на текущем зуме. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function pixelDistance(map: any, from: [number, number], to: [number, number], zoom: number): number {
  try {
    const projection = map.options.get('projection');
    const a = projection.toGlobalPixels(from, zoom) as [number, number];
    const b = projection.toGlobalPixels(to, zoom) as [number, number];
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

// У стандартной карты слой может находиться внутри группы слоёв.
function baseLayer(node: any): any {
  if (!node) return null;
  if (node.getTileStatus) return node;
  let found = null;
  node.each?.((child: unknown) => { found ??= baseLayer(child); });
  return found;
}

function waitForTiles(map: any, signal: AbortSignal) {
  const layer = baseLayer(map.layers);
  if (!layer || signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timeout = window.setTimeout(finish, 1200);
    const frame = requestAnimationFrame(check);
    function finish() {
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
      layer.events.remove('tileloadchange', check);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    function check() {
      const { readyTileNumber, totalTileNumber } = layer.getTileStatus();
      if (totalTileNumber && readyTileNumber >= totalTileNumber) finish();
    }
    signal.addEventListener('abort', finish, { once: true });
    layer.events.add('tileloadchange', check);
  });
}

function pinLayoutClass(ymaps: { templateLayoutFactory: { createClass: (html: string) => unknown } }) {
  return ymaps.templateLayoutFactory.createClass(`
    <div class="map-pin map-pin--heart $[properties.activeClass] $[properties.fanClass]" style="$[properties.fanStyle]">
      <div class="map-pin__inner">
        <div class="map-pin__heart-wrap">
          <svg class="map-pin__heart-svg" viewBox="0 0 40 42" xmlns="http://www.w3.org/2000/svg">
            <path class="map-pin__heart-shape" d="M20 37 C20 37 5 25.5 5 15.5 C5 9.5 9.5 5 15.5 5 C18.5 5 20.5 7 20 9.5 C19.5 7 21.5 5 24.5 5 C30.5 5 35 9.5 35 15.5 C35 25.5 20 37 20 37 Z"/>
          </svg>
          <span class="map-pin__heart-num">$[properties.label]</span>
        </div>
      </div>
      <div class="map-pin__shadow"></div>
    </div>
  `);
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
  const pinLayoutRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const placemarksRef = useRef<Map<string, any>>(new Map());
  /** Последние отрисованные данные пина — чтобы не трогать DOM зря во время анимации. */
  const pinStateRef = useRef<Map<string, string>>(new Map());
  /** Клик по любому сердечку веера → id верхней (видимая цифра). */
  const pinClickAliasRef = useRef<Map<string, string>>(new Map());
  const flight = useRef<AbortController | null>(null);
  const transitionRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<MapStatus>('loading');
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
        pinLayoutRef.current = pinLayoutClass(ymaps);

        const { initialCenter, initialZoom } = initialView.current;

        map = new ymaps.Map(
          containerRef.current,
          {
            center: [initialCenter.lat, initialCenter.lng],
            zoom: initialZoom,
            controls: [],
            behaviors: ['drag', 'multiTouch', 'scrollZoom'],
          },
          {
            suppressMapOpenBlock: true,
            // На телефоне дробный зум при щипке — иначе зум «ступеньками».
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
    const layout = pinLayoutRef.current;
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
        const props = {
          label: pin.label,
          activeClass: pin.active ? 'map-pin--active' : '',
          fanClass: fan.interactive ? 'map-pin--fan-top' : 'map-pin--fan-under',
          fanStyle: `--fan-angle:${fan.angle}deg;--fan-x:${fan.x.toFixed(1)}px;--fan-y:${fan.y.toFixed(1)}px;`,
        };
        const signature = `${pin.label}|${props.activeClass}|${props.fanClass}|${pin.lat}|${pin.lng}|${fan.angle}|${fan.x.toFixed(1)}|${fan.y.toFixed(1)}|${fan.clickId}|${fan.interactive}`;

        if (!placemark) {
          placemark = new ymaps.Placemark([pin.lat, pin.lng], props, {
            iconLayout: 'default#imageWithContent',
            iconImageHref:
              'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
            iconImageSize: [PIN_W, PIN_H],
            iconImageOffset: [-PIN_W / 2, -PIN_H],
            iconContentOffset: [0, 0],
            iconContentLayout: layout,
            hasBalloon: false,
            hasHint: false,
            cursor: fan.interactive ? 'pointer' : 'default',
            zIndex: fan.z,
            zIndexHover: fan.z,
            interactivityModel: fan.interactive ? 'default#opaque' : 'default#silent',
          });
          const ownId = pin.id;
          placemark.events.add('click', (event: { stopPropagation: () => void }) => {
            event.stopPropagation();
            lastPinClickAtRef.current = Date.now();
            const target = pinClickAliasRef.current.get(ownId) ?? ownId;
            pinClickRef.current?.(target);
          });
          map.geoObjects.add(placemark);
          existing.set(pin.id, placemark);
        } else if (drawn.get(pin.id) !== signature) {
          placemark.geometry.setCoordinates([pin.lat, pin.lng]);
          placemark.properties.set(props);
          placemark.options.set({
            iconImageOffset: [-PIN_W / 2, -PIN_H],
            zIndex: fan.z,
            zIndexHover: fan.z,
            cursor: fan.interactive ? 'pointer' : 'default',
            interactivityModel: fan.interactive ? 'default#opaque' : 'default#silent',
          });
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
      }, 120);
    };

    map.events.add('actionbegin', cancelSettle);
    map.events.add('actionend', settleFan);
    return () => {
      cancelSettle();
      map.events.remove('actionbegin', cancelSettle);
      map.events.remove('actionend', settleFan);
    };
  }, [pins, ready]);

  function cancelFlight() {
    flight.current?.abort();
    flight.current = null;
    transitionRef.current?.classList.remove('is-travelling');
    mapRef.current?.action.stop();
  }

  // Между городами нет общего набора видимых тайлов. Меняем регион
  // под короткой анимацией маршрута без скачивания промежуточных масштабов.
  async function changeRegion(map: any, move: () => PromiseLike<unknown>, signal: AbortSignal) {
    const cover = transitionRef.current;
    if (!cover || !cover.animate) {
      await move();
      return;
    }
    let animation = cover.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 230, fill: 'forwards', easing: 'ease-out',
    });
    const cancel = () => animation.cancel();
    signal.addEventListener('abort', cancel, { once: true });
    cover.classList.add('is-travelling');
    try {
      await animation.finished;
      if (signal.aborted) return;
      await move();
      if (signal.aborted) return;
      await waitForTiles(map, signal);
      if (signal.aborted) return;
      animation.cancel();
      animation = cover.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 330, easing: 'ease-in-out',
      });
      await animation.finished;
    } finally {
      signal.removeEventListener('abort', cancel);
      animation.cancel();
      if (flight.current?.signal === signal) cover.classList.remove('is-travelling');
    }
  }

  async function moveCamera(map: any, far: boolean, duration: number,
    move: (ms: number) => PromiseLike<unknown>) {
    cancelFlight();
    const controller = new AbortController();
    flight.current = controller;
    const ms = motionDuration(duration);
    try {
      if (far && ms) {
        await changeRegion(map, () => move(0), controller.signal);
      } else {
        await move(ms);
      }
      return !controller.signal.aborted;
    } catch {
      return false;
    } finally {
      if (flight.current === controller) flight.current = null;
    }
  }

  function fitAll(points: Coordinates[], duration = 650) {
    const map = mapRef.current;
    if (!map || !points.length) return;
    const first = points[0];
    const currentZoom = map.getZoom();
    const [width, height] = map.container.getSize();
    const center = map.getCenter();
    const far = points.some(p =>
      pixelDistance(map, center, [p.lat, p.lng], currentZoom) > 3 * Math.max(width, height));
    const timingFunction = 'ease-in-out';
    if (points.every(p => p.lat === first.lat && p.lng === first.lng)) {
      void moveCamera(map, far || Math.abs(currentZoom - 15) > 3, duration, ms =>
        map.setCenter([first.lat, first.lng], 15, { duration: ms, timingFunction }));
      return;
    }
    const bounds = ymapsRef.current.util.bounds.fromPoints(points.map(p => [p.lat, p.lng]));
    const margin = Math.min(140, Math.floor(height * 0.3));
    void moveCamera(map, far, duration, ms => map.setBounds(bounds, {
      duration: ms, timingFunction, zoomMargin: [margin, 72, margin, 42],
    }));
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
    async flyTo(lat, lng, zoom = 15, duration = 1100) {
      const map = mapRef.current;
      if (!map) return false;
      const target: [number, number] = [lat, lng];
      const currentZoom = map.getZoom();
      const distance = pixelDistance(map, map.getCenter(), target, currentZoom);
      const [width, height] = map.container.getSize();
      const sameZoom = Math.abs(currentZoom - zoom) < 0.01;
      if (distance < 1 && sameZoom) return true;
      const far = distance > Math.max(width, height) * 1.5 || Math.abs(currentZoom - zoom) > 3;
      return moveCamera(map, far, duration, ms => {
        const timingFunction = 'ease-in-out';
        if (ms && sameZoom) {
          return map.panTo(target, {
            flying: false, safe: false, timingFunction,
            duration: Math.round(ms * 0.78),
          });
        }
        return map.setCenter(target, zoom, { duration: ms, timingFunction });
      });
    },
  }), []);

  return (
    <div className="map-canvas">
      <div ref={containerRef} className="map-canvas__map"
        onPointerDownCapture={() => { if (flight.current) cancelFlight(); }}
        onWheelCapture={() => { if (flight.current) cancelFlight(); }}
      />
      <div className="map-journey" ref={transitionRef} aria-hidden="true">
        <svg viewBox="0 0 240 96" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
          <circle cx="18" cy="74" r="6" fill="currentColor" />
          <path d="M32 73C102 72 133 6 94 13S117 119 207 38" strokeDasharray="3 9" />
          <path fill="currentColor" d="M219 39s-15-10-15-19a8 8 0 0 1 15-3 8 8 0 0 1 15 3c0 9-15 19-15 19Z" />
        </svg>
      </div>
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
