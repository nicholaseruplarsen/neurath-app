// Types for webpush.mjs, which the backend imports at run time.
export interface Subscription { endpoint: string; keys: { p256dh: string; auth: string } }
export function storeFile(): string
export function vapid(file?: string): { publicKey: string; privateKey: string }
export function subscribe(sub: unknown, label?: string, file?: string): number
export function encrypt(sub: Subscription, payload: string): Buffer
export function pushAll(message: string, opts?: { title?: string; url?: string; icon?: string }, file?: string): Promise<{ sent: number }>
export function readStore(file?: string): { vapid: { publicKey: string; privateKey: string } | null; subscriptions: (Subscription & { label?: string; at?: string })[] }
export function withoutPreamble(text: string): string
export function titleOf(title: string): string
