import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Button } from './Button';
import { haptic, openTgLink } from '../telegram';

interface SubscribeGateProps {
  channel: string;
  channelUrl: string;
  mapTitle: string;
  authorName: string | null;
  /** Перепроверить подписку; true — можно открывать карту. */
  onCheck: () => Promise<boolean>;
}

/** Экран перед картой: подписка на канал, потом карта. */
export function SubscribeGate({ channel, channelUrl, mapTitle, authorName, onCheck }: SubscribeGateProps) {
  const [checking, setChecking] = useState(false);
  const [notYet, setNotYet] = useState(false);
  const wentToChannel = useRef(false);

  async function check(silent = false) {
    if (checking) return;
    setChecking(true);
    try {
      const ok = await onCheck();
      if (ok) {
        haptic('medium');
        return;
      }
      if (!silent) {
        setNotYet(true);
        haptic('soft');
      }
    } catch {
      if (!silent) setNotYet(true);
    } finally {
      setChecking(false);
    }
  }

  // Вернулись из канала — сразу проверяем, без лишнего нажатия.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && wentToChannel.current) {
        wentToChannel.current = false;
        void check(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const title = mapTitle.trim() || 'Карта воспоминаний';

  return (
    <div className="link-screen">
      <motion.div
        className="link-screen__card"
        initial={{ opacity: 0, y: 30, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 240, damping: 26 }}
      >
        <motion.div
          className="link-screen__seal"
          initial={{ scale: 0, rotate: -30 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ delay: 0.2, type: 'spring', stiffness: 320, damping: 18 }}
        >
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 4h16v12H5.17L4 17.17V4z" />
            <path d="M8 9h8M8 12h5" />
          </svg>
        </motion.div>

        <h1 className="link-screen__title">Почти открыли</h1>
        <p className="link-screen__subtitle">
          {authorName ? `${authorName} приготовил(а) для вас «${title}».` : `Для вас приготовили «${title}».`}{' '}
          Подпишитесь на канал {channel}, и карта откроется.
        </p>

        <div className="link-screen__actions">
          <Button
            wide
            onClick={() => {
              wentToChannel.current = true;
              setNotYet(false);
              haptic('light');
              openTgLink(channelUrl);
            }}
          >
            Подписаться на канал
          </Button>
          <Button variant="ghost" wide disabled={checking} onClick={() => void check()}>
            {checking ? 'Проверяем…' : 'Я подписался — открыть карту'}
          </Button>
        </div>

        <AnimatePresence>
          {notYet && (
            <motion.p
              className="subscribe-gate__hint"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
            >
              Пока не видим подписку. Подпишитесь и нажмите ещё раз.
            </motion.p>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
