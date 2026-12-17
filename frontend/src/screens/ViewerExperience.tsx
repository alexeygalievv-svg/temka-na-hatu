import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { IntroSettings, MemoryPoint } from '../types';
import { haptic } from '../telegram';
import { MapCanvas, type MapHandle, type MapStatus } from '../components/MapCanvas';
import { MemoryCard } from '../components/MemoryCard';
import { Button } from '../components/Button';
import { IntroOverlay } from '../components/IntroOverlay';
import { PlaceDate } from '../components/PlaceDate';

type Stage = 'intro' | 'tour' | 'explore';

interface ViewerExperienceProps {
  title: string;
  authorName: string | null;
  intro: IntroSettings;
  points: MemoryPoint[];
  /** Кнопка выхода (используется в предпросмотре). */
  onExit?: () => void;
  exitLabel?: string;
}

const WIDE_ZOOM = 13;
const CLOSE_ZOOM = 15;

/**
 * Экран получателя: интро → по очереди подлёт к месту и карточка → свободная карта.
 */
export function ViewerExperience({
  title,
  authorName,
  intro,
  points,
  onExit,
  exitLabel,
}: ViewerExperienceProps) {
  const mapRef = useRef<MapHandle>(null);
  const [mapStatus, setMapStatus] = useState<MapStatus>('loading');
  const [stage, setStage] = useState<Stage>('intro');
  const [visibleCount, setVisibleCount] = useState(0);
  const [tourIndex, setTourIndex] = useState(0);
  const [cardOpen, setCardOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hintVisible, setHintVisible] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);

  useEffect(() => {
    if (stage !== 'explore' || mapStatus !== 'ready') return;
    mapRef.current?.fitAll(points);
    const timer = window.setTimeout(() => setHintVisible(false), 4200);
    return () => window.clearTimeout(timer);
  }, [stage, mapStatus, points]);

  useEffect(() => {
    const map = mapRef.current;
    const point = points[tourIndex];
    if (stage !== 'tour' || !point || !map || !autoOpen || mapStatus === 'loading') return;
    let cancelled = false;
    let moving = true;
    const travel = async () => {
      // При недоступной карте истории и фотографии всё равно можно посмотреть.
      const arrived = mapStatus === 'error' || await map.flyTo(point.lat, point.lng, CLOSE_ZOOM);
      moving = false;
      if (cancelled) return;
      setAutoOpen(false);
      if (arrived) {
        setCardOpen(true);
        haptic('medium');
      }
    };
    void travel();
    return () => {
      cancelled = true;
      if (moving) map.cancelFlight();
    };
  }, [stage, tourIndex, points, autoOpen, mapStatus]);

  function openCard() {
    setAutoOpen(false);
    setCardOpen(true);
  }

  function finishTour() {
    setAutoOpen(false);
    setCardOpen(false);
    setActiveId(null);
    setVisibleCount(points.length);
    setHintVisible(true);
    setStage('explore');
    haptic('medium');
  }

  function showStop(index: number) {
    if (!points[index]) return finishTour();
    setCardOpen(false);
    setActiveId(null);
    setTourIndex(index);
    setVisibleCount((count) => Math.max(count, index + 1));
    setStage('tour');
    setAutoOpen(true);
  }

  function goNext() {
    if (tourIndex >= points.length - 1) {
      finishTour();
      return;
    }
    showStop(tourIndex + 1);
  }

  function goBack() {
    if (tourIndex > 0) {
      showStop(tourIndex - 1);
      return;
    }
    setAutoOpen(false);
    setCardOpen(false);
    setActiveId(null);
    setVisibleCount(0);
    setStage('intro');
    haptic('soft');
  }

  const tourPoint = points[tourIndex] ?? null;
  const activePoint =
    stage === 'tour'
      ? cardOpen
        ? tourPoint
        : null
      : points.find((point) => point.id === activeId) ?? null;
  const activeIndex = activePoint ? points.indexOf(activePoint) : -1;
  const lastStop = tourIndex >= points.length - 1;

  const pins = useMemo(
    () =>
      points.slice(0, visibleCount).map((point, i) => ({
        id: point.id,
        lat: point.lat,
        lng: point.lng,
        label: String(i + 1),
        active: stage === 'tour' ? i === tourIndex : point.id === activeId,
      })),
    [points, visibleCount, stage, tourIndex, activeId],
  );

  return (
    <div className="viewer">
      <MapCanvas
        ref={mapRef}
        initialCenter={points[0] ?? { lat: 55.7512, lng: 37.6184 }}
        initialZoom={WIDE_ZOOM}
        pins={pins}
        onStatus={setMapStatus}
        showControls={stage === 'explore'}
        onPinClick={(id) => {
          if (stage === 'tour') {
            if (id === tourPoint?.id) {
              haptic('light');
              openCard();
            }
            return;
          }
          if (stage !== 'explore') return;
          haptic('light');
          setHintVisible(false);
          setActiveId(id);
        }}
      />

      <AnimatePresence>
        {stage === 'intro' && (
          <motion.div
            className="viewer__intro"
            exit={{ opacity: 0, scale: 1.04 }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          >
            <IntroOverlay
              title={title}
              authorName={authorName}
              eyebrow={intro.eyebrow}
              message={intro.message}
              buttonText={intro.buttonText}
              photoPreview={intro.photoPreview}
              pointCount={points.length}
              onOpen={() => showStop(0)}
            />
            {onExit && (
              <button type="button" className="viewer__skip" onClick={finishTour}>
                Пропустить
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {stage === 'tour' && (
        <button type="button" className="viewer__skip" onClick={finishTour}>
          Пропустить
        </button>
      )}

      <AnimatePresence mode="wait">
        {stage === 'tour' && !cardOpen && tourPoint && (
          <motion.div
            key={tourPoint.id}
            className="viewer__caption"
            initial={{ opacity: 0, y: 26, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -14, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 300, damping: 28 }}
            onClick={() => {
              haptic('light');
              openCard();
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') openCard();
            }}
          >
            <span className="viewer__caption-num"><span>{tourIndex + 1}</span></span>
            <span className="viewer__caption-copy">
              <span className="viewer__caption-title">
                {tourPoint.title || `Место ${tourIndex + 1}`}
              </span>
              <PlaceDate value={tourPoint.happenedOn} className="place-date--caption" />
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {stage === 'tour' && !cardOpen && (
        <div className="viewer__tour-dock">
          <Button variant="ghost" wide onClick={goBack}>
            Назад
          </Button>
          <Button wide onClick={goNext}>
            {lastStop ? 'Смотреть карту' : 'Далее'}
          </Button>
        </div>
      )}

      <AnimatePresence>
        {stage === 'explore' && (
          <motion.header
            className="viewer__topbar"
            initial={{ opacity: 0, y: -18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="viewer__topbar-info">
              <h2>{title}</h2>
              {authorName && <span>от {authorName}</span>}
            </div>
            {onExit && (
              <Button variant="ghost" onClick={onExit}>
                {exitLabel ?? 'Назад'}
              </Button>
            )}
          </motion.header>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {stage === 'explore' && mapStatus === 'ready' && hintVisible && !activeId && (
          <motion.div
            className="viewer__explore-hint"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          >
            Нажмите на сердце, чтобы открыть историю
          </motion.div>
        )}
      </AnimatePresence>

      <MemoryCard
        point={activePoint}
        index={activeIndex}
        total={points.length}
        dismissible
        backLabel={stage === 'tour' ? 'Назад' : undefined}
        onBack={stage === 'tour' ? goBack : undefined}
        nextLabel={stage === 'tour' ? (lastStop ? 'Смотреть карту' : 'Далее') : undefined}
        onNext={stage === 'tour' ? goNext : undefined}
        onClose={() => {
          if (stage === 'tour') setCardOpen(false);
          else setActiveId(null);
        }}
      />
    </div>
  );
}
