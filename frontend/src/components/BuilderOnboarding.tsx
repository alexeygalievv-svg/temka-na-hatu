import { motion } from 'framer-motion';
import { Button } from './Button';
import { Icon } from './Icon';

interface BuilderOnboardingProps {
  onStart: () => void;
}

export function BuilderOnboarding({ onStart }: BuilderOnboardingProps) {
  return (
    <motion.div
      className="builder-onboarding"
      role="dialog"
      aria-labelledby="welcome-title"
      exit={{ opacity: 0 }}
      transition={{ duration: 0.26 }}
    >
      <motion.div
        className="builder-onboarding__card"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      >
        <img className="keepsake" src="/keepsake.svg" alt="" width="360" height="218" />
        <span className="builder-onboarding__eyebrow">Карта воспоминаний</span>
        <h1 id="welcome-title" className="builder-onboarding__title">
          Соберите карту<br /><em>ваших мест</em>
        </h1>
        <ul className="builder-onboarding__steps">
          <li><Icon name="pin" />Дважды коснитесь карты, чтобы отметить место</li>
          <li><Icon name="cover" />Добавьте фото и историю</li>
          <li><Icon name="link" />Отправьте ссылку близкому человеку</li>
        </ul>
        <Button onClick={onStart}>Начать<Icon name="arrow" size={20} /></Button>
      </motion.div>
    </motion.div>
  );
}
