/**
 * Стабильная высота приложения и высота экранной клавиатуры.
 *
 * Схема как в нативных приложениях: интерфейс не меняет размер и не двигается,
 * когда появляется клавиатура. Она просто перекрывает низ экрана, а панели
 * с полями дают докрутить нужное поле над ней.
 *
 * - `--app-h` — высота приложения без клавиатуры (Android сжимает окно — мы нет,
 *   поэтому карта не пересчитывает размер и не съезжает);
 * - событие VIEWPORT_EVENT с высотой клавиатуры — для панелей.
 */

const MIN_KEYBOARD = 80;
export const VIEWPORT_EVENT = 'app-viewport-change';

/** Контейнеры, которые никогда не должны прокручиваться (браузер крутит их при фокусе). */
const LOCKED = '#root, .app, .screen, .builder, .viewer, .sheet';

let stableHeight = 0;
let keyboard = 0;
let frame = 0;

function isTyping(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLElement &&
    active.matches(
      'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, [contenteditable="true"]',
    )
  );
}

/** Нижняя граница видимой области (верх клавиатуры) в координатах страницы. */
export function visibleBottom(): number {
  const vv = window.visualViewport;
  return vv ? vv.height + vv.offsetTop : window.innerHeight;
}

export function keyboardHeight(): number {
  return keyboard;
}

function measure() {
  frame = 0;
  const inner = window.innerHeight;
  const typing = isTyping();

  if (!typing || stableHeight === 0) stableHeight = inner;
  else stableHeight = Math.max(stableHeight, inner);

  const overlap = Math.max(0, Math.round(stableHeight - visibleBottom()));
  const next = typing && overlap > MIN_KEYBOARD ? overlap : 0;

  document.documentElement.style.setProperty('--app-h', `${stableHeight}px`);

  // Мелкие колебания (подсказки над клавиатурой) не дёргают интерфейс.
  if ((next === 0) !== (keyboard === 0) || Math.abs(next - keyboard) > 24) {
    keyboard = next;
    window.dispatchEvent(new CustomEvent(VIEWPORT_EVENT, { detail: { keyboard } }));
  }

  if (window.scrollY !== 0) window.scrollTo(0, 0);
}

function schedule() {
  if (frame) return;
  frame = window.requestAnimationFrame(measure);
}

export function initViewport(): void {
  measure();
  window.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('scroll', schedule);
  document.addEventListener('focusin', schedule);
  document.addEventListener('focusout', () => {
    schedule();
    window.setTimeout(schedule, 150);
    window.setTimeout(schedule, 450);
  });
  window.addEventListener('orientationchange', () => {
    stableHeight = 0;
    window.setTimeout(schedule, 300);
  });

  // Браузер при фокусе прокручивает даже overflow:hidden-контейнеры — тогда
  // весь экран с картой уезжает вверх. Сразу возвращаем их на место.
  document.addEventListener(
    'scroll',
    (event) => {
      if (event.target === document) {
        if (window.scrollY !== 0) window.scrollTo(0, 0);
        return;
      }
      const el = event.target;
      if (el instanceof HTMLElement && el.matches(LOCKED) && (el.scrollTop !== 0 || el.scrollLeft !== 0)) {
        el.scrollTop = 0;
        el.scrollLeft = 0;
      }
    },
    { capture: true, passive: true },
  );
}
