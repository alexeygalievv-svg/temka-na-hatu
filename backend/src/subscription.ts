import { env } from './env.js';
import { channelUrl, isChannelMember } from './telegramBot.js';

export interface SubscriptionStatus {
  /** Можно открывать карту. */
  allowed: boolean;
  channel: string | null;
  channelUrl: string | null;
}

/** Подписку кэшируем ненадолго, отказ — нет: человек может подписаться через секунду. */
const CACHE_MS = 10 * 60 * 1000;
const subscribedUntil = new Map<number, number>();
let lastWarning = 0;

export async function checkSubscription(userId: number): Promise<SubscriptionStatus> {
  const channel = env.requiredChannel;
  if (!channel) return { allowed: true, channel: null, channelUrl: null };
  const url = channelUrl(channel);

  const cached = subscribedUntil.get(userId);
  if (cached && cached > Date.now()) return { allowed: true, channel, channelUrl: url };

  try {
    const subscribed = await isChannelMember(channel, userId);
    if (subscribed) subscribedUntil.set(userId, Date.now() + CACHE_MS);
    else subscribedUntil.delete(userId);
    return { allowed: subscribed, channel, channelUrl: url };
  } catch (error) {
    // Бот не админ канала или Telegram недоступен — не ломаем открытие карты.
    if (Date.now() - lastWarning > 60_000) {
      lastWarning = Date.now();
      console.error(
        `[subscription] Не удалось проверить подписку на ${channel}. ` +
          'Добавьте бота администратором канала.',
        error,
      );
    }
    return { allowed: true, channel, channelUrl: url };
  }
}
