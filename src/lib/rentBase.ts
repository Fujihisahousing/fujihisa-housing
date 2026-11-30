// 元家賃（元家賃比較・変動値の基準になる賃料）の持ち方と、変動値の計算。
//
// 元家賃の持ち方は物件で2通りある。
//  ・プランドール堂島：rent_history の基準日（2019-05-01 付で57室ぶん登録済み）の値。
//  ・それ以外：settings の rent_base_<物件ID> に入れた値（RentBase）。
//    rent_history は請求額の計算にも使うので、比べるためだけの元家賃を
//    そこへ入れると過去の月の請求額まで変わってしまう。だから分けて持つ。
import { effectiveRentKyoeki } from './calc'
import { propertiesRepo, rentHistoryRepo, settingsRepo, unitsRepo } from './repositories'
import type { RentHistory, Unit } from '../types'

/** 元家賃を賃料履歴から引く物件 */
export const HISTORY_BASE_PROPERTY = 'プランドール堂島'
/** 元家賃比較を出す物件（物件名は完全一致） */
const COMPARE_PROPERTIES = [
  HISTORY_BASE_PROPERTY,
  'プランドール守口',
  'ルネスプランドール守口',
  'シャーメゾン新大阪',
  'プランドール道頓堀',
]
export const hasRentComparison = (propertyName: string) => COMPARE_PROPERTIES.includes(propertyName)

/** settings に入れた元家賃。rooms のキーは units.id */
export interface RentBase {
  /** 見出しに出す基準（例：2026年11月30日時点） */
  label: string
  /** 表の下の注記に足す説明（値上げ済みの部屋の扱いなど） */
  note?: string
  rooms: Record<string, { rent: number; kyoeki: number }>
}
export const rentBaseKey = (propertyId: string) => `rent_base_${propertyId}`

/** 堂島の元家賃の基準日。この日時点で有効だった賃料を「元家賃」とする */
export const BASE_YEAR = 2019
export const BASE_MONTH = 5

const n = (v: unknown) => Number(v ?? 0) || 0

/** 1室の元家賃。rentBase を渡したらその値、null なら賃料履歴から引く（堂島） */
export function baseOf(unit: Unit, history: RentHistory[] | undefined, rentBase: RentBase | null) {
  const base = rentBase ? rentBase.rooms[unit.id] : effectiveRentKyoeki(unit, history, BASE_YEAR, BASE_MONTH)
  return { rent: n(base?.rent), kyoeki: n(base?.kyoeki) }
}

/** 現在合計 − 元家賃合計。元家賃が無い（0円）部屋は比べようがないので 0 */
export function diffFromBase(unit: Unit, base: { rent: number; kyoeki: number }): number {
  const total = base.rent + base.kyoeki
  return total > 0 ? n(unit.rent) + n(unit.kyoeki) - total : 0
}

/** レントロールの変動値欄に入れる文字列（例 +5,000）。変動なしは空欄 */
export function variationText(diff: number): string | null {
  if (diff === 0) return null
  return (diff > 0 ? '+' : '-') + Math.abs(diff).toLocaleString('ja-JP')
}

/**
 * 部屋の変動値（units.variation）を元家賃との差額にそろえる。賃料・共益費を変えたあとに呼ぶ。
 * 元家賃比較の対象でない物件と、元家賃の無い部屋には触らない（手入力のまま）。
 */
export async function syncVariation(unitId: string): Promise<void> {
  const unit = await unitsRepo.getById(unitId)
  if (!unit) return
  const property = await propertiesRepo.get(unit.property_id)
  if (!property || !hasRentComparison(property.name)) return

  const usesHistory = property.name === HISTORY_BASE_PROPERTY
  const rentBase = usesHistory ? null : await settingsRepo.get<RentBase>(rentBaseKey(property.id))
  if (!usesHistory && !rentBase) return
  const history = usesHistory ? await rentHistoryRepo.listByUnit(unitId) : undefined
  const base = baseOf(unit, history, rentBase)
  if (base.rent + base.kyoeki <= 0) return

  const next = variationText(diffFromBase(unit, base))
  if ((unit.variation || null) !== next) await unitsRepo.update(unitId, { variation: next })
}
