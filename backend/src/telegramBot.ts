import { env } from './env.js';

const API_BASE = `https://api.telegram.org/bot${env.telegramBotToken}`;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function mapStartParam(mapId: string): string {
  return `map_${mapId}`;
}

function miniAppUrl(startapp?: string): string {
  const base = `https://t.me/${env.botUsername}/${env.miniAppShortName}`;
  if (!startapp) return base;
  return `${base}?startapp=${encodeURIComponent(startapp)}`;
}

/** Окно «Поделиться» в Telegram со ссылкой на карту. */
export function mapShareLink(mapId: string): string {
  const url = encodeURIComponent(miniAppUrl(mapStartParam(mapId)));
  const text = encodeURIComponent('Я собрал для тебя карту наших мест');
  return `https://t.me/share/url?url=${url}&text=${text}`;
}

/** Прямое открытие Mini App на карте. */
export function mapOpenLink(mapId: string): string {
  return miniAppUrl(mapStartParam(mapId));
}

/** Открытие конструктора в Mini App. */
export function builderOpenLink(): string {
  return miniAppUrl();
}

/** Ссылка через /start — бот пришлёт кнопку (запасной вариант). */
export function mapBotStartLink(mapId: string): string {
  return `https://t.me/${env.botUsername}?start=${mapStartParam(mapId)}`;
}

async function callTelegram<T>(method: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${API_BASE}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as { ok: boolean; description?: string; result?: T };
  if (!data.ok) {
    throw new Error(data.description ?? `Telegram API ${method} failed`);
  }
  return data.result as T;
}

export async function sendMessage(
  chatId: number,
  text: string,
  extra?: { reply_markup?: { inline_keyboard: Array<Array<{ text: string; url: string }>> } },
): Promise<void> {
  await callTelegram('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...extra,
  });
}

const SUBSCRIBED_STATUSES = new Set(['creator', 'administrator', 'member']);

/** Публичная ссылка на канал из `@username`. */
export function channelUrl(channel: string): string {
  return `https://t.me/${channel.replace(/^@/, '')}`;
}

/** Подписан ли пользователь на канал. Бросает ошибку, если бот не может проверить. */
export async function isChannelMember(channel: string, userId: number): Promise<boolean> {
  const member = await callTelegram<{ status: string; is_member?: boolean }>('getChatMember', {
    chat_id: channel,
    user_id: userId,
  });
  if (SUBSCRIBED_STATUSES.has(member.status)) return true;
  return member.status === 'restricted' && member.is_member === true;
}

export async function setWebhook(url: string, secretToken?: string): Promise<void> {
  await callTelegram('setWebhook', {
    url,
    allowed_updates: ['message'],
    ...(secretToken ? { secret_token: secretToken } : {}),
  });
}

export async function setBotCommands(): Promise<void> {
  await callTelegram('setMyCommands', {
    commands: [
      { command: 'start', description: 'Создать карту' },
    ],
  });
}
