// 現況報告書（印刷／PDF）。A3横1枚に全物件を段組みで収める。
// 参照した「入居状況（共有用）」と同じく、入居者欄は個人／法人の属性のみ（氏名は出さない）。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Printer } from 'lucide-react'
import { unitsRepo } from '../../lib/repositories'
import { useAppStore } from '../../state/useAppStore'
import '../../reports/print.css'
import '../../reports/statusReport.css'
import { buildBlocks, FIXED_RENT_TOTAL, NO_GRAY_ROOMS } from './buildBlocks'
import type { Block } from './buildBlocks'
import { isDisposedForStatusReport } from '../../lib/calc'
import { floorMark, unitKey } from '../../lib/sortUnits'
import { maxRoomDigits, padRoom } from '../../lib/format'
import type { Property, Unit } from '../../types'

const n = (v: unknown) => Number(v ?? 0) || 0
const num = (v?: number | null) => (n(v) ? n(v).toLocaleString('ja-JP') : '')
const text = (v?: string | null) => (v && String(v).trim() ? String(v) : '')

// 状況ごとの見た目（CSS側で配色を持つ）
const STATUS_TONE: Record<string, string> = {
  入居: 'is-occupied',
  空室: 'is-vacant',
  入予: 'is-incoming',
  退予: 'is-leaving',
  停止: 'is-stopped',
}

const isChargeable = (u: Unit) => u.status === '入居' || u.status === '退予'

/** 駐輪駐車：￥を外して桁区切りに統一する。金額でない記載（家賃込み等）はそのまま */
function parkingText(s?: string | null): string {
  if (!s || !String(s).trim()) return ''
  const t = String(s).trim()
  const m = t.match(/^[¥￥]?\s*([0-9][0-9,]*)\s*$/)
  return m ? Number(m[1].replace(/,/g, '')).toLocaleString('ja-JP') : t
}

// 検査済証（和暦の年月。例「昭和63年4月」）から築年数を出す
function buildingAge(wareki?: string | null): string {
  if (!wareki) return ''
  const m = wareki.match(/(昭和|平成|令和)\s*(\d+|元)年/)
  if (!m) return ''
  const base = m[1] === '昭和' ? 1925 : m[1] === '平成' ? 1988 : 2018
  const year = base + (m[2] === '元' ? 1 : Number(m[2]))
  return `築${new Date().getFullYear() - year}年`
}
const parkingYen = (s?: string | null) => {
  const m = s ? String(s).match(/[0-9][0-9,]*/) : null
  return m ? parseInt(m[0].replace(/,/g, ''), 10) : 0
}

/** 変動値（自由入力）から金額を読む。「+5,000」「-3,000」「△3,000」「¥5,000円」などを想定。
 *  マイナスは -／−（全角）／△／▲ のいずれでも表せる（会計表記に合わせる）。
 *  数字が読めない記述（「要相談」など）は 0 として無視する。 */
function variationYen(s?: string | null): number {
  if (!s) return 0
  const t = String(s).trim()
  const m = t.match(/([+\-−△▲]?)\s*[¥￥]?\s*([0-9][0-9,]*)/)
  if (!m) return 0
  const v = parseInt(m[2].replace(/,/g, ''), 10)
  return /[\-−△▲]/.test(m[1]) ? -v : v
}

/** 行の背景を階ごとに白／薄い色で交互にするための「階のまとまり」。
 *  数字で始まる号室（101・1203・７F・３F－C）は階数、駐車場はまとめて1つ、
 *  屋上・地下室など階の無い区画は1室ずつ別扱い。
 *  戸建てのように複数の現場を1ブロックにまとめた帯（grouped）は、
 *  同じ分譲地（豊野町1・2・3 など＝同じ物件）を1つのまとまりにする。 */
function floorGroup(u: Unit, grouped: boolean): string {
  if (grouped) return `site:${u.property_id}`
  const k = unitKey(u)
  if (k.rank === 1) return 'parking'
  const head = String(u.room ?? '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).trim()
  if (k.rank === 0 && /^\d/.test(head)) return `f${k.floor}`
  return `room:${u.id}`
}
/** 部屋の並び順のまま、階が変わるたびに白⇔薄い色を切り替える（true＝薄い色） */
function floorBands(rooms: Unit[], grouped: boolean): boolean[] {
  let band = false
  let prev: string | null = null
  return rooms.map((u) => {
    const g = floorGroup(u, grouped)
    if (prev !== null && g !== prev) band = !band
    prev = g
    return band
  })
}

/** 変動値（＋）の色。金額の小さい順に 緑→青→紫→茶→ピンク。足りなければ繰り返す。
 *  隣り合う色が似ないよう色相を離してある（青と青紫は紙で見分けにくかった） */
const UP_PALETTE = ['#15803d', '#1d4ed8', '#7e22ce', '#92400e', '#be185d']
/** 建物の中で同じ金額がくり返し出てくるときだけ使う単色 */
const UP_UNIFORM = '#4338ca'
/**
 * 変動値の色を建物（帯）ごとに決める。
 * - 同じ金額が2室以上ある建物（堂島・ルネス守口など）は、金額ごとに色を変える
 *   （堂島なら +7,000 と +15,000 は別の色。同じ金額はどの階でも同じ色）
 * - 金額が全部ばらばらの建物（道頓堀など）は、全部同じ色
 * マイナスは赤（CSS の is-down）なのでここでは扱わない。
 */
function variationColors(rooms: Unit[]): Map<number, string> {
  const counts = new Map<number, number>()
  for (const u of rooms) {
    const v = variationYen(u.variation)
    if (v > 0) counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  const values = [...counts.keys()].sort((a, b) => a - b)
  const repeated = [...counts.values()].some((c) => c > 1)
  return new Map(
    values.map((v, i) => [v, repeated && values.length > 1 ? UP_PALETTE[i % UP_PALETTE.length] : UP_UNIFORM]),
  )
}
const variationTone = (v: number) => (v > 0 ? ' is-up' : v < 0 ? ' is-down' : '')

export function PrintCurrentStatus({ properties }: { properties: Property[] }) {
  const activeProperty = useAppStore((s) => s.activeProperty)
  const [units, setUnits] = useState<Unit[]>([])
  const [loading, setLoading] = useState(true)

  // print.css は A4縦なので、この画面を開いている間だけ A3横に上書きする
  useEffect(() => {
    const el = document.createElement('style')
    el.textContent = '@media print { @page { size: A3 landscape; margin: 8mm; } }'
    document.head.appendChild(el)
    return () => {
      document.head.removeChild(el)
    }
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setUnits(activeProperty ? await unitsRepo.listByProperty(activeProperty) : await unitsRepo.listAll())
    } finally {
      setLoading(false)
    }
  }, [activeProperty])

  useEffect(() => {
    void load()
  }, [load])

  // 決済後の物件は現況報告書から外す（決済月の翌月から）。DBは消さない。
  const blocks = useMemo<Block[]>(() => {
    const today = new Date()
    const visible = properties.filter((p) => !isDisposedForStatusReport(p.disposed_date, today))
    return buildBlocks(units, visible)
  }, [units, properties])

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-slate-500 text-sm py-8 justify-center">
        <Loader2 className="w-4 h-4 animate-spin" /> 読み込み中…
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <span className="text-sm font-medium text-slate-700">現況報告書</span>
        <span className="text-xs text-slate-500">
          A3横1枚。印刷ダイアログで用紙をA3・横にして「PDFとして保存」
        </span>
        <button
          onClick={() => window.print()}
          className="ml-auto flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
        >
          <Printer className="w-4 h-4" /> 印刷 / PDF
        </button>
      </div>

      {units.length === 0 ? (
        <div className="text-center text-slate-400 text-sm py-12">部屋が登録されていません。</div>
      ) : (
        <div id="print-root">
          <CurrentStatusSheet blocks={blocks} today={new Date()} />
        </div>
      )}
    </div>
  )
}

/** 印刷される本体。データ取得から切り離してあるので単体で表示確認できる */
export function CurrentStatusSheet({ blocks, today }: { blocks: Block[]; today: Date }) {
  const all = blocks.flatMap((b) => b.rooms)
  const counted = all.filter((u) => u.status !== '停止')
  const occupied = all.filter(isChargeable)
  // 内訳が空欄の物件（フジヒサFJ）は、行の賃料が0の間だけ固定の合計を足す
  const fixedExtra = blocks.reduce((s, b) => {
    const fixed = FIXED_RENT_TOTAL[b.property.name]
    const rowRent = b.rooms.filter(isChargeable).reduce((a, u) => a + n(u.rent), 0)
    return s + (fixed && !rowRent ? fixed : 0)
  }, 0)
  const monthly =
    occupied.reduce((s, u) => s + n(u.rent) + n(u.kyoeki) + parkingYen(u.parking), 0) + fixedExtra

  return (
    <div className="sr-page">
      <header className="sr-head">
        <div className="sr-title">
          <span className="sr-kicker">FUJIHISA HOUSING</span>
          <h1>入居状況一覧</h1>
        </div>
        <div className="sr-kpis">
          <Kpi label="TOTAL" value={String(counted.length)} unit="戸" />
          <Kpi label="OCCUPIED" value={String(occupied.length)} unit="戸" />
          <Kpi
            label="OCCUPANCY"
            value={counted.length ? ((occupied.length / counted.length) * 100).toFixed(1) : '0.0'}
            unit="%"
            accent
          />
          <Kpi label="MONTHLY" value={`¥${monthly.toLocaleString('ja-JP')}`} />
        </div>
        <div className="sr-date">
          {today.toLocaleDateString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit' })}
        </div>
      </header>

      <div className="sr-cols">
        {blocks.map(({ label, property, rooms }) => {
          const c = rooms.filter((u) => u.status !== '停止')
          const o = rooms.filter(isChargeable)
          // 賃料・共益費・駐輪駐車の計は課金対象（入居・退予）だけを足す。
          const sum = o.reduce(
            (a, u) => ({
              rent: a.rent + n(u.rent),
              kyoeki: a.kyoeki + n(u.kyoeki),
              parking: a.parking + parkingYen(u.parking),
            }),
            { rent: 0, kyoeki: 0, parking: 0 },
          )
          // 内訳が空欄で合計だけ決まっている物件（フジヒサFJ）は固定の合計を使う
          if (!sum.rent && FIXED_RENT_TOTAL[property.name]) sum.rent = FIXED_RENT_TOTAL[property.name]
          const breakdown = property.name in FIXED_RENT_TOTAL
          // 変動値だけは停止中・空室も含めて全部屋を足す（家賃の増減の総額を見るため）。
          // 「合計（賃料＋共益費）」には含めない。計の行に参考として出すだけ。
          const variationSum = rooms.reduce((a, u) => a + variationYen(u.variation), 0)
          const bands = floorBands(rooms, !!property.group_name)
          const upColors = variationColors(rooms)
          return (
            <section className="sr-block" key={property.id}>
              <div className="sr-block-head">
                <h2>{label}</h2>
                <span className="sr-rate">
                  {o.length}/{c.length}
                  <i>{c.length ? Math.round((o.length / c.length) * 100) : 0}%</i>
                </span>
              </div>
              {property.inspection_date && (
                <div className="sr-block-meta">
                  検査済証 {property.inspection_date}
                  <span>{buildingAge(property.inspection_date)}</span>
                </div>
              )}
              <table className="sr-table">
                {/* colgroup の直下は <col> だけ並べる。同じ行にコメントを置くと
                    空白がテキストノードとして colgroup の子になり React が警告する */}
                <colgroup>
                  {/* 号室 */}
                  <col style={{ width: '12%' }} />
                  {/* 用途 */}
                  <col style={{ width: '10%' }} />
                  {/* 入居者 */}
                  <col style={{ width: '9%' }} />
                  {/* 賃料 */}
                  <col style={{ width: '13%' }} />
                  {/* 共益費 */}
                  <col style={{ width: '11%' }} />
                  {/* 変動値 */}
                  <col style={{ width: '11%' }} />
                  {/* 駐輪駐車 */}
                  <col style={{ width: '11%' }} />
                  {/* 状況 */}
                  <col style={{ width: '10%' }} />
                  {/* 備考 */}
                  <col style={{ width: '13%' }} />
                </colgroup>
                {/* 内訳の帯（フジヒサFJ）は見出し行を省く。戸建ての真下に同じ段で収めるため
                    （列幅は全帯共通なので、上の帯の見出しがそのまま効く） */}
                {!breakdown && (
                  <thead>
                    <tr>
                      <th>号室</th>
                      <th>用途</th>
                      <th>入居者</th>
                      <th className="r">賃料</th>
                      <th className="r">共益費</th>
                      <th className="r">変動値</th>
                      <th className="r">駐輪駐車</th>
                      <th className="c">状況</th>
                      <th>備考</th>
                    </tr>
                  </thead>
                )}
                <tbody>
                  {/* 号室の一の位を揃える桁数は物件（この帯）単位で決める */}
                  {rooms.map((u, i, all) => {
                    const roomWidth = maxRoomDigits(all.map((x) => x.room))
                    // 停止中の部屋は賃料・共益費・駐輪駐車を出さない（募集していないため）。
                    // 入予・空室・停止は収入が入らないので、行を濃いグレーに白文字にする（is-pending）。
                    const stopped = u.status === '停止'
                    // ただし NO_GRAY_ROOMS（守口802）は停止でも通常の行の見た目にする
                    const noIncome =
                      (stopped && !NO_GRAY_ROOMS[property.name]?.includes(String(u.room ?? '').trim())) ||
                      u.status === '入予' ||
                      u.status === '空室'
                    const rowClass = noIncome ? 'is-pending' : bands[i] ? 'is-band' : undefined
                    // 階数の偶奇記号（■/□）はプランドール堂島のみ付ける。101号室は特例で付けない
                    const mark =
                      property.name === 'プランドール堂島' && String(u.room ?? '').trim() !== '101'
                        ? floorMark(u)
                        : ''
                    return (
                      <tr key={u.id} className={rowClass}>
                        {breakdown ? (
                          // 内訳の帯（フジヒサFJ）は内訳名が長いので、号室・用途・入居者を1つの欄にする
                          <td className="rm wide" colSpan={3}>
                            {text(u.room)}
                          </td>
                        ) : (
                          <>
                            <td className="rm">
                              {(() => {
                                const room = padRoom(text(u.room), roomWidth)
                                return mark ? `${room}　${mark}` : room
                              })()}
                            </td>
                            <td>{text(u.use_type)}</td>
                            <td>{text(u.tenant_type)}</td>
                          </>
                        )}
                        <td className="r">{stopped ? '' : num(u.rent)}</td>
                        <td className="r">{stopped ? '' : num(u.kyoeki)}</td>
                        <td
                          className={'vr' + variationTone(variationYen(u.variation))}
                          style={{ color: upColors.get(variationYen(u.variation)) }}
                        >
                          {text(u.variation)}
                        </td>
                        <td className="r">{stopped ? '' : parkingText(u.parking)}</td>
                        <td className="c">
                          <span className={'sr-pill ' + (STATUS_TONE[u.status ?? ''] ?? '')}>
                            {text(u.status)}
                          </span>
                        </td>
                        <td className="nt">{text(u.notes)}</td>
                      </tr>
                    )
                  })}
                  {/* 内訳の帯は共益費・駐輪駐車が無く「計」と「合計」が同じ額になるので、計の行を省く */}
                  {!breakdown && (
                  <tr className="sr-total">
                    <td colSpan={3}>計</td>
                    <td className="r">{num(sum.rent)}</td>
                    <td className="r">{num(sum.kyoeki)}</td>
                    {/* 変動値の計。各室は「+5,000」のように＋付きで入力されるが、
                        計では＋を付けない（0 のときは空欄のまま） */}
                    {/* 計は他の計（賃料・共益費）と同じ黒の太字。部屋ごとの色分けとは別 */}
                    <td className={'r' + (variationSum < 0 ? ' vr is-down' : '')}>{variationSum ? num(variationSum) : ''}</td>
                    <td className="r">{num(sum.parking)}</td>
                    <td colSpan={2} />
                  </tr>
                  )}
                  <tr className="sr-grand">
                    <td colSpan={3}>合計（賃料＋共益費）</td>
                    <td className="r" colSpan={2}>{num(sum.rent + sum.kyoeki)}</td>
                    <td colSpan={4} />
                  </tr>
                </tbody>
              </table>
            </section>
          )
        })}
      </div>
    </div>
  )
}

function Kpi({
  label,
  value,
  unit,
  accent,
}: {
  label: string
  value: string
  unit?: string
  accent?: boolean
}) {
  return (
    <div className={'sr-kpi' + (accent ? ' is-accent' : '')}>
      <span className="sr-kpi-label">{label}</span>
      <span className="sr-kpi-value">
        {value}
        {unit && <i>{unit}</i>}
      </span>
    </div>
  )
}
