import { useEffect, useState } from 'react';

/** На Android открывающий тап ещё не закончился, когда панель уже на экране. */
export function useSheetReady(openKey: string | false, delay = 480) {
  const [readyKey, setReadyKey] = useState<string | false>(false);

  useEffect(() => {
    if (!openKey) return;
    const timer = window.setTimeout(() => setReadyKey(openKey), delay);
    return () => {
      window.clearTimeout(timer);
      setReadyKey(false);
    };
  }, [openKey, delay]);

  return Boolean(openKey && readyKey === openKey);
}
