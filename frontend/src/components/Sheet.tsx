import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useDragControls } from 'framer-motion';
import { hideSoftKeyboard } from '../lib/keyboard';
import { useSheetReady } from '../lib/sheetOpen';
import { keyboardHeight, VIEWPORT_EVENT } from '../lib/viewport';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
}

/** Плавно докручивает поле до видимой области панели, без рывков. */
function scrollFieldIntoView(field: HTMLElement, scroller: HTMLElement) {
  const fieldBox = field.getBoundingClientRect();
  const scrollerBox = scroller.getBoundingClientRect();
  const padding = 20;
  let delta = 0;
  if (fieldBox.top < scrollerBox.top + padding) {
    delta = fieldBox.top - (scrollerBox.top + padding);
  } else if (fieldBox.bottom > scrollerBox.bottom - padding) {
    delta = Math.min(
      fieldBox.bottom - (scrollerBox.bottom - padding),
      fieldBox.top - (scrollerBox.top + padding),
    );
  }
  if (Math.abs(delta) < 2) return;
  scroller.scrollTo({ top: scroller.scrollTop + delta, behavior: 'smooth' });
}

/** Нижняя панель: свайп вниз только за ручку, содержимое свободно скроллится. */
export function Sheet({ open, onClose, title, children }: SheetProps) {
  const dragControls = useDragControls();
  const bodyRef = useRef<HTMLDivElement>(null);
  const ready = useSheetReady(open && title ? title : open ? 'sheet' : false);

  useEffect(() => {
    if (!open) return;
    const body = bodyRef.current;
    if (!body) return;
    let timer = 0;

    const revealActive = (delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && body.contains(active) && active.matches('input, textarea')) {
          scrollFieldIntoView(active, body);
        }
      }, delay);
    };

    // Ждём, пока панель доедет над клавиатурой (переход ~0.32с), и только потом докручиваем.
    const onFocus = () => revealActive(keyboardHeight() > 0 ? 60 : 340);
    const onViewport = () => revealActive(340);

    body.addEventListener('focusin', onFocus);
    window.addEventListener(VIEWPORT_EVENT, onViewport);
    return () => {
      window.clearTimeout(timer);
      body.removeEventListener('focusin', onFocus);
      window.removeEventListener(VIEWPORT_EVENT, onViewport);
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
            style={{ pointerEvents: ready ? 'auto' : 'none' }}
            onClick={ready ? onClose : undefined}
          />
          <motion.div
            className="sheet"
            role="dialog"
            initial={{ y: '105%' }}
            animate={{ y: 0 }}
            exit={{ y: '105%' }}
            transition={{ type: 'spring', stiffness: 320, damping: 34 }}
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
