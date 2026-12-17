/** Загрузчик Яндекс Карт JS API 2.1. */
declare global {
  interface Window {
    ymaps: any;
  }
}

let loader: Promise<unknown> | null = null;
const PLACEHOLDER_KEYS = new Set(['', 'your-yandex-maps-key', 'ваш-ключ-яндекс-карт']);

export function loadYmaps(): Promise<any> {
  if (loader) return loader;
  const apiKey = import.meta.env.VITE_YANDEX_MAPS_API_KEY?.trim();
  if (!apiKey || PLACEHOLDER_KEYS.has(apiKey)) {
    return Promise.reject(new Error('Не указан VITE_YANDEX_MAPS_API_KEY'));
  }

  loader = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = window.setTimeout(fail, 12000);

    function fail() {
      window.clearTimeout(timer);
      script.remove();
      reject(new Error('Яндекс Карты недоступны'));
    }

    function ready() {
      if (!window.ymaps?.ready) return fail();
      window.ymaps.ready(() => {
        window.clearTimeout(timer);
        resolve(window.ymaps);
      }, fail);
    }

    if (window.ymaps?.ready) return ready();
    script.src = `https://api-maps.yandex.ru/2.1/?apikey=${encodeURIComponent(apiKey)}&lang=ru_RU`;
    script.async = true;
    script.onload = ready;
    script.onerror = fail;
    document.head.appendChild(script);
  }).catch((error) => {
    loader = null;
    throw error;
  });
  return loader;
}
