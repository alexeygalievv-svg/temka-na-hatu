import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';
import { AnimatePresence, motion, useDragControls } from 'framer-motion';
import { hideSoftKeyboard } from '../lib/keyboard';
import { useSheetReady } from '../lib/sheetOpen';
import { keyboardHeight, VIEWPORT_EVENT, visibleBottom } from '../lib/viewport';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /**
   * Высокая панель с полями ввода. Она не двигается при появлении клавиатуры:
   * клавиатура просто перекрывает её низ, а поле докручивается над клавиатурой.
   */
  tall?: boolean;
  children: ReactNode;
}

const BODY_PADDING = 28;
const FIELD_GAP = 24;

function isTextField(node: Element | null): node is HTMLElement {
  return (
    node instanceof HTMLElement &&
    node.matches('input:not([type="file"]):not([type="checkbox"]):not([type="radio"]), textarea')
  );
}

/** Плавно докручивает поле так, чтобы оно стояло над клавиатурой. */
function revealField(field: HTMLElement, scroller: HTMLElement) {
  const box = field.getBoundingClientRect();
  const area = scroller.getBoundingClientRect();
  const top = area.top + FIELD_GAP;
  const bottom = Math.min(area.bottom, visibleBottom()) - FIELD_GAP;
  let delta = 0;
  if (box.bottom > bottom) delta = box.bottom - bottom;
  if (box.top - delta < top) delta = box.top - top;
  if (Math.abs(delta) < 2) return;
  scroller.scrollTo({ top: scroller.scrollTop + delta, behavior: 'smooth' });
}

/** Нижняя панель: свайп вниз только за ручку, содержимое свободно скроллится. */
export function Sheet({ open, onClose, title, tall, children }: SheetProps) {
  const dragControls = useDragControls();
  const bodyRef = useRef<HTMLDivElement>(null);
  const ready = useSheetReady(open && title ? title : open ? 'sheet' : false);

  useEffect(() => {
    if (!open) return;
    const body = bodyRef.current;
    if (!body) return;
    let revealTimer = 0;
    let paddingTimer = 0;

    const revealActive = (delay: number) => {
      window.clearTimeout(revealTimer);
      revealTimer = window.setTimeout(() => {
        const active = document.activeElement;
        if (isTextField(active) && body.contains(active)) revealField(active, body);
      }, delay);
    };

    // Под клавиатурой оставляем место для прокрутки, чтобы любое поле можно было поднять над ней.
    const applyKeyboard = (kb: number) => {
      window.clearTimeout(paddingTimer);
      if (kb > 0) {
        body.style.paddingBottom = `${BODY_PADDING + kb}px`;
        revealActive(30);
        return;
      }
      // Клавиатура уехала: сначала плавно возвращаем прокрутку, потом убираем запас — без скачка.
      const maxScroll = Math.max(0, body.scrollHeight - body.clientHeight - (parseFloat(body.style.paddingBottom || '0') - BODY_PADDING));
      if (body.scrollTop > maxScroll) body.scrollTo({ top: maxScroll, behavior: 'smooth' });
      paddingTimer = window.setTimeout(() => {
        body.style.paddingBottom = '';
      }, 380);
    };

    const onFocus = (event: FocusEvent) => {
      if (!isTextField(event.target as Element)) return;
      // Клавиатура уже открыта (переход между полями) — докручиваем сразу.
      if (keyboardHeight() > 0) revealActive(30);
    };
    const onViewport = (event: Event) => {
      applyKeyboard((event as CustomEvent<{ keyboard: number }>).detail.keyboard);
    };

    if (keyboardHeight() > 0) applyKeyboard(keyboardHeight());
    body.addEventListener('focusin', onFocus);
    window.addEventListener(VIEWPORT_EVENT, onViewport);
    return () => {
      window.clearTimeout(revealTimer);
      window.clearTimeout(paddingTimer);
      body.removeEventListener('focusin', onFocus);
      window.removeEventListener(VIEWPORT_EVENT, onViewport);
      body.style.paddingBottom = '';
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="sheet-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={ready ? onClose : undefined}
          />
          <motion.div
            className={tall ? 'sheet sheet--tall' : 'sheet'}
            role="dialog"
            initial={{ y: '105%' }}
            animate={{ y: 0 }}
            exit={{ y: '105%' }}
            transition={{ type: 'tween', duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
            drag={ready ? 'y' : false}
            dragListener={false}
            dragControls={dragControls}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.5 }}
            onDragEnd={(_, info) => {
              if (!ready) return;
              if (info.offset.y > 90 || info.velocity.y > 500) onClose();
            }}
          >
            <button type="button" className="sheet__close" aria-label="Закрыть" onClick={onClose}>
              <Icon name="close" size={18} />
            </button>
            <div
              className="sheet__handle"
              onPointerDown={(event) => {
                if (!ready) return;
                hideSoftKeyboard();
                dragControls.start(event);
              }}
            >
              <div className="sheet__grip" aria-hidden="true" />
              {title && <h3 className="sheet__title">{title}</h3>}
            </div>
            <div ref={bodyRef} className="sheet__body">
              {children}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
