import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import type { MemoryMapData } from '../types';
import { normalizeIntro } from '../types';
import { fetchMap, fetchMapAccess, type MapAccess } from '../api';
import { ViewerExperience } from './ViewerExperience';
import { SubscribeGate } from '../components/SubscribeGate';

interface ViewerScreenProps {
  mapId: string;
}

export function ViewerScreen({ mapId }: ViewerScreenProps) {
  const [data, setData] = useState<MemoryMapData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [access, setAccess] = useState<MapAccess | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Если проверка недоступна (например, открыли вне Telegram) — не блокируем карту.
    fetchMapAccess(mapId)
      .then((result) => {
        if (!cancelled) setAccess(result);
      })
      .catch(() => {
        if (!cancelled) setAccess({ allowed: true, channel: null, channelUrl: null });
      });
    fetchMap(mapId)
      .then((map) => {
        if (!cancelled) setData(map);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [mapId]);

  if (error) {
    return (
      <div className="status-screen">
        <h2>Карта не нашлась</h2>
        <p>{error}</p>
      </div>
    );
  }

  if (!data || !access) {
    return (
      <div className="status-screen">
        <motion.div
          className="publish-overlay__seal"
          animate={{ rotate: 360 }}
          transition={{ repeat: Infinity, duration: 2.4, ease: 'linear' }}
        />
        <p>Открываем карту…</p>
      </div>
    );
  }

  if (!access.allowed && access.channel && access.channelUrl) {
    return (
      <SubscribeGate
        channel={access.channel}
        channelUrl={access.channelUrl}
        mapTitle={data.title}
        authorName={data.authorName}
        onCheck={async () => {
          const next = await fetchMapAccess(mapId);
          setAccess(next);
          return next.allowed;
        }}
      />
    );
  }

  return (
    <ViewerExperience
      title={data.title}
      authorName={data.authorName}
      intro={normalizeIntro(data.intro)}
      points={data.points}
    />
  );
}
