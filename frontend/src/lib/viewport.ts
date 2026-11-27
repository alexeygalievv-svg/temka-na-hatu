/**
 * Стабильная высота приложения и высота экранной клавиатуры.
 *
 * Когда открывается клавиатура, Android сжимает окно, а iOS сдвигает страницу.
 * Из-за этого карта пересчитывала размер, а панели прыгали рывками.
 * Здесь высота приложения держится постоянной (`--app-h`), а клавиатура
 * отдаётся отдельной переменной (`--kb`), по которой панели плавно поднимаются.
 */

const MIN_KEYBOARD = 80;
export const VIEWPORT_EVENT = 'app-viewport-change';

let stableHeight = 0;
let keyboard = 0;
let frame = 0;

function isTyping(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLElement &&
    active.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, [contenteditable="true"]')
  );
}

function measure() {
  frame = 0;
  const root = document.documentElement;
  const inner = window.innerHeight;
  const vv = window.visualViewport;
  const visibleBottom = vv ? vv.height + vv.offsetTop : inner;

  // Пока клавиатуры нет — запоминаем настоящую высоту (в т.ч. после поворота экрана).
  if (!isTyping() || stableHeight === 0) stableHeight = inner;
  else stableHeight = Math.max(stableHeight, inner);

  const overlap = Math.max(0, Math.round(stableHeight - visibleBottom));
  const nextKeyboard = isTyping() && overlap > MIN_KEYBOARD ? overlap : 0;

  root.style.setProperty('--app-h', `${stableHeight}px`);
  if (nextKeyboard !== keyboard) {
    keyboard = nextKeyboard;
    root.style.setProperty('--kb', `${keyboard}px`);
    root.classList.toggle('kb-open', keyboard > 0);
    window.dispatchEvent(new CustomEvent(VIEWPORT_EVENT, { detail: { keyboard } }));
  }

  // iOS прокручивает документ к полю ввода — возвращаем его на место, двигаем только панель.
  if (window.scrollY !== 0 || document.documentElement.scrollTop !== 0) window.scrollTo(0, 0);
}

function schedule() {
  if (frame) return;
  frame = window.requestAnimationFrame(measure);
}

export function keyboardHeight(): number {
  return keyboard;
}

export function initViewport(): void {
  measure();
  window.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('scroll', schedule);
  window.addEventListener('scroll', schedule, { passive: true });
  document.addEventListener('focusin', schedule);
  // После скрытия клавиатуры окно возвращается не сразу — перемеряем ещё пару раз.
  document.addEventListener('focusout', () => {
    schedule();
    window.setTimeout(schedule, 120);
    window.setTimeout(schedule, 400);
  });
  window.addEventListener('orientationchange', () => {
    stableHeight = 0;
    window.setTimeout(schedule, 300);
  });
}
