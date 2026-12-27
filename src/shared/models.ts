import type { ModelInfo, Settings } from './types'

/** 又快又便宜的那一类：先看它自己的说明，再看名字。 */
export const isThrifty = (id: string, about = '') => /\b(affordable|inexpensive|cheap|low[- ]cost)/i.test(about) || /(^|[-./])(luna|mini|nano|haiku|lite)([-.]|$)/i.test(id)

/** 翻译用哪个模型：设置里选的，不然是列在最前的便宜的那个，都没有时和修改用同一个。 */
export const translatorOf = (models: ModelInfo[], s: Pick<Settings, 'translator' | 'model'>): string | null =>
  (models.find((m) => m.id === s.translator) ?? models.find((m) => m.thrifty))?.id ?? s.model
