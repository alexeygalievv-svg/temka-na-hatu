import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { DraftPoint, IntroSettings, PublishProgress } from './types';
import { DEFAULT_INTRO } from './types';
import { getStartParam, getUserName, haptic } from './telegram';
import { addPoint, createMap, uploadPhoto } from './api';
import { compressImage, fileFromPreview, fileToDataUrl } from './lib/compressImage';
import { clearDraft, loadDraft, restorePoints, saveDraftDebounced, saveDraftNow } from './lib/draftStorage';
import { BuilderScreen } from './screens/BuilderScreen';
import { PreviewScreen } from './screens/PreviewScreen';
import { ViewerScreen } from './screens/ViewerScreen';
import { LinkScreen } from './screens/LinkScreen';

type Route =
  | { name: 'builder' }
  | { name: 'preview' }
  | { name: 'link'; link: string }
  | { name: 'viewer'; mapId: string };

function Screen({ children }: { children: ReactNode }) {
  return (
    <motion.div
      className="screen"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

export default function App() {
  const viewMapId = useMemo(() => {
    const param = getStartParam();
    return param?.startsWith('map_') ? param.slice(4) : null;
  }, []);

  const [route, setRoute] = useState<Route>(() => {
    if (viewMapId) return { name: 'viewer', mapId: viewMapId };
    return { name: 'builder' };
  });
  // Подставляем черновик до создания карты, чтобы не загружать сначала Москву.
  const [draft, setDraft] = useState(() => {
    const saved = viewMapId ? null : loadDraft();
    return {
      mapTitle: saved?.mapTitle ?? 'Наши места',
      authorName: saved?.authorName ?? getUserName() ?? '',
      intro: saved?.intro ?? DEFAULT_INTRO,
      points: saved ? restorePoints(saved.points) : [] as DraftPoint[],
    };
  });
  const { mapTitle, authorName, intro, points } = draft;
  const [publishing, setPublishing] = useState<PublishProgress | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const lastPublishedRef = useRef<{ link: string; signature: string } | null>(null);

  function patchIntro(patch: Partial<IntroSettings>) {
    if (patch.photoPreview !== undefined && intro.photoPreview?.startsWith('blob:') &&
        intro.photoPreview !== patch.photoPreview) {
      URL.revokeObjectURL(intro.photoPreview);
    }
    setDraft(prev => ({ ...prev, intro: { ...prev.intro, ...patch } }));
  }

  useEffect(() => {
    if (!viewMapId) saveDraftDebounced(draft);
  }, [viewMapId, draft]);

  async function publish() {
    if (draft.points.length === 0) throw new Error('Добавьте хотя бы одно место');
    if (publishing) throw new Error('Публикация уже идёт');
    setPublishError(null);
    try {
      setPublishing({ step: 'map' });
      const introPreview = draft.intro.photoPreview;
      let introPhotoDataUrl =
        introPreview?.startsWith('data:image/') ? introPreview : undefined;
      if (!introPhotoDataUrl) {
        const introFile = await fileFromPreview(
          draft.intro.photoFile,
          introPreview,
          'intro.jpg',
        );
        if (introFile) {
          introPhotoDataUrl = await fileToDataUrl(await compressImage(introFile));
        }
      }

      const mapPayload = {
        title: draft.mapTitle.trim() || 'Карта воспоминаний',
        authorName: draft.authorName.trim() || getUserName(),
        introEyebrow: draft.intro.eyebrow,
        introMessage: draft.intro.message,
        introButton: draft.intro.buttonText,
        introPhotoDataUrl,
      };
      let created: { id: string; link: string; introPhotoUrl?: string | null };
      try {
        created = await createMap(mapPayload);
      } catch {
        created = await createMap({ ...mapPayload, introPhotoDataUrl: undefined });
      }
      const { id, link } = created;
      const createdIntroUrl = created.introPhotoUrl ?? null;
      const publishedPoints = [...draft.points];
      for (let i = 0; i < publishedPoints.length; i++) {
        const point = publishedPoints[i];
        let photoUrl: string | null = null;
        const pointFile = await fileFromPreview(point.photoFile, point.photoPreview, `photo-${i}.jpg`);
        if (pointFile) {
          setPublishing({ step: 'photo', index: i, total: publishedPoints.length });
          photoUrl = (await uploadPhoto(id, await compressImage(pointFile))).url;
        } else if (point.photoPreview?.startsWith('http')) {
          photoUrl = point.photoPreview;
        }
        setPublishing({ step: 'point', index: i, total: publishedPoints.length });
        await addPoint(id, {
          title: point.title.trim() || `Место ${i + 1}`,
          description: point.description.trim(),
          photoUrl,
          happenedOn: point.happenedOn,
          lat: point.lat,
          lng: point.lng,
          orderIndex: i,
        });
        if (photoUrl && photoUrl !== point.photoPreview) {
          if (point.photoPreview?.startsWith('blob:')) URL.revokeObjectURL(point.photoPreview);
          publishedPoints[i] = { ...point, photoFile: null, photoPreview: photoUrl };
        }
      }
      if (createdIntroUrl && draft.intro.photoPreview?.startsWith('blob:')) {
        URL.revokeObjectURL(draft.intro.photoPreview);
      }
      const nextIntro = createdIntroUrl
        ? { ...draft.intro, photoFile: null, photoPreview: createdIntroUrl }
        : draft.intro;
      const published = { ...draft, intro: nextIntro, points: publishedPoints };
      setDraft(published);
      await saveDraftNow(published);
      haptic('medium');
      return { link, signature: draftSignature(published) };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Что-то пошло не так';
      if (message.includes('401') || message.toLowerCase().includes('init data')) {
        setPublishError('Откройте приложение через Telegram-бота и попробуйте снова');
      } else {
        setPublishError(message);
      }
      throw error instanceof Error ? error : new Error(message);
    } finally {
      setPublishing(null);
    }
  }

  /** Отпечаток содержимого карты — чтобы не создавать дубликат, если ничего не менялось. */
  function draftSignature(value: typeof draft): string {
    return JSON.stringify({
      t: value.mapTitle.trim(),
      a: value.authorName.trim(),
      i: [value.intro.eyebrow, value.intro.message, value.intro.buttonText, value.intro.photoPreview],
      p: value.points.map((p) => [p.title, p.description, p.lat, p.lng, p.happenedOn, p.photoPreview]),
    });
  }

  async function handlePublish() {
    const last = lastPublishedRef.current;
    if (last && last.signature === draftSignature(draft)) {
      setRoute({ name: 'link', link: last.link });
      return;
    }
    try {
      const { link, signature } = await publish();
      lastPublishedRef.current = { link, signature };
      setRoute({ name: 'link', link });
    } catch {
      // ошибка уже показана тостом в конструкторе
    }
  }

  function resetAll() {
    points.forEach((point) => {
      if (point.photoPreview?.startsWith('blob:')) URL.revokeObjectURL(point.photoPreview);
    });
    if (intro.photoPreview?.startsWith('blob:')) URL.revokeObjectURL(intro.photoPreview);
    clearDraft();
    lastPublishedRef.current = null;
    setDraft({ mapTitle: 'Наши места', authorName: getUserName() ?? '', intro: DEFAULT_INTRO, points: [] });
    setPublishError(null);
    setPublishing(null);
    setRoute({ name: 'builder' });
    haptic('soft');
  }

  return (
    <div className="app">
      <AnimatePresence mode="wait">
        {route.name === 'builder' && (
          <Screen key="builder">
            <BuilderScreen
              title={mapTitle}
              onTitleChange={(mapTitle) => setDraft(prev => ({ ...prev, mapTitle }))}
              authorName={authorName}
              onAuthorNameChange={(authorName) => setDraft(prev => ({ ...prev, authorName }))}
              intro={intro}
              onIntroChange={patchIntro}
              points={points}
              onPointsChange={(points) => setDraft(prev => ({ ...prev, points }))}
              onPreview={() => setRoute({ name: 'preview' })}
              onPublish={() => void handlePublish()}
              onReset={resetAll}
              publishing={publishing}
              publishError={publishError}
              onDismissError={() => setPublishError(null)}
            />
          </Screen>
        )}
        {route.name === 'preview' && (
          <Screen key="preview">
            <PreviewScreen
              title={mapTitle}
              authorName={authorName}
              intro={intro}
              points={points}
              onBack={() => setRoute({ name: 'builder' })}
            />
          </Screen>
        )}
        {route.name === 'link' && (
          <Screen key="link">
            <LinkScreen
              link={route.link}
              title={mapTitle}
              onBack={() => setRoute({ name: 'builder' })}
              onReset={resetAll}
            />
          </Screen>
        )}
        {route.name === 'viewer' && (
          <Screen key="viewer">
            <ViewerScreen mapId={route.mapId} />
          </Screen>
        )}
      </AnimatePresence>
    </div>
  );
}
