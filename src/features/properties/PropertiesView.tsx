// 物件・部屋マスタ管理（CRUD）。記帳・集計の土台。SOW スコープ 2.1。
import { useCallback, useEffect, useState } from 'react'
import { Plus, Pencil, Trash2, Loader2, DoorOpen, ChevronDown, ChevronRight, Users } from 'lucide-react'
import { Modal } from '../../components/common/Modal'
import { LeaseManager } from '../leases/LeaseManager'
import { MoveEventsPanel, applyDueMoveIns } from './MoveEvents'
import { useAuth } from '../../auth/AuthProvider'
import { propertiesRepo, unitsRepo, rentHistoryRepo, paymentRecordsRepo, moveEventsRepo, moveOutLedgerRepo } from '../../lib/repositories'
import { unitCompare } from '../../lib/sortUnits'
import { isLotProperty, lotName, lotNumberOf, LOT_SPEC_FIELDS } from '../../lib/lots'
import { effectiveRentKyoeki } from '../../lib/calc'
import { resyncUnit, saveRentHistoryPlan } from '../../lib/resync'
import { syncVariation } from '../../lib/rentBase'
import { applyRentHistoryPlan, changedRentFields, planRentHistoryEdit, type RentField, type RentValues } from '../../lib/rentHistoryPlan'
import { statusBadgeClass } from '../../lib/status'
import { yen, today } from '../../lib/format'
import { UNIT_STATUSES, USE_TYPES, PAYMENT_METHODS, type MoveEvent, type MoveOutLedgerEntry, type Property, type RentHistory, type Unit, type UnitSpec } from '../../types'

export function PropertiesView({ onChanged }: { onChanged: () => void }) {
  const [properties, setProperties] = useState<Property[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Partial<Property> | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  // 物件／入居／退去の3タブ。入退去は全物件を横断して一覧したいので、
  // 物件パネルの中ではなくこの画面のトップに置いている。
  const [tab, setTab] = useState<'物件' | '入居' | '退去'>('物件')
  const [units, setUnits] = useState<Unit[]>([])
  const [events, setEvents] = useState<MoveEvent[]>([])
  const [history, setHistory] = useState<RentHistory[]>([])
  // 退去帳簿（転居先住所）。RPC が admin 以外には何も返さないので、非adminでは空のまま
  const [ledger, setLedger] = useState<MoveOutLedgerEntry[]>([])
  const [moveLoading, setMoveLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setProperties(await propertiesRepo.list())
    } finally {
      setLoading(false)
    }
  }, [])

  /** 入退去タブで使う全物件ぶんのデータ。賃料履歴も要る
   *  （日割りの目安と退去月の満額を、その月時点の賃料で出すため） */
  const loadMove = useCallback(async () => {
    setMoveLoading(true)
    try {
      const us = await unitsRepo.listAll()
      setUnits(us)
      const ids = us.map((u) => u.id)
      const [ev, hs, lg] = await Promise.all([
        moveEventsRepo.listByUnitIds(ids),
        rentHistoryRepo.listByUnitIds(ids),
        moveOutLedgerRepo.listByUnitIds(ids),
      ])
      setLedger(lg)
      // 入居予定日が来た予約を部屋へ反映する。サーバー側の定時処理が無いので、
      // 画面を開いた時点で追いつかせる。反映したら部屋と記録を読み直す。
      if ((await applyDueMoveIns(us, ev)) > 0) {
        const us2 = await unitsRepo.listAll()
        setUnits(us2)
        setEvents(await moveEventsRepo.listByUnitIds(us2.map((u) => u.id)))
        setHistory(await rentHistoryRepo.listByUnitIds(us2.map((u) => u.id)))
        setLedger(await moveOutLedgerRepo.listByUnitIds(us2.map((u) => u.id)))
        return
      }
      setEvents(ev)
      setHistory(hs)
    } finally {
      setMoveLoading(false)
    }
  }, [])

  useEffect(() => {
    if (tab !== '物件') void loadMove()
  }, [tab, loadMove])

  useEffect(() => {
    void load()
  }, [load])

  async function removeProperty(p: Property) {
    if (!window.confirm(`物件「${p.name}」を削除しますか？\n（部屋・記帳も連動して削除されます）`)) return
    await propertiesRepo.remove(p.id)
    await load()
    onChanged()
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold text-slate-800">物件・部屋の管理</h2>
        <span className="flex-1" />
        {(['物件', '入居', '退去'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={
              'rounded-xl px-3 py-2 text-sm font-medium transition-colors ' +
              (tab === t
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50')
            }
          >
            {t}
          </button>
        ))}
        {tab === '物件' && (
          <button
            onClick={() => setEditing({})}
            className="flex items-center gap-1.5 rounded-xl bg-slate-900 text-white px-3 py-2 text-sm font-medium hover:bg-slate-800"
          >
            <Plus className="w-4 h-4" /> 物件を追加
          </button>
        )}
      </div>

      {tab !== '物件' ? (
        <MoveEventsPanel
          kind={tab}
          units={units}
          properties={properties}
          history={history}
          events={events}
          ledger={ledger}
          loading={moveLoading}
          onChanged={loadMove}
        />
      ) : loading ? (
        <div className="flex items-center gap-2 text-slate-500 text-sm py-8 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> 読み込み中…
        </div>
      ) : properties.length === 0 ? (
        <div className="text-center text-slate-400 text-sm py-12">
          物件がありません。「物件を追加」から登録してください。
        </div>
      ) : (
        <ul className="space-y-2">
          {properties.map((p) => (
            <li key={p.id} className="rounded-xl bg-white border border-slate-200">
              <div className="flex items-center gap-3 px-4 py-3">
                <button
                  onClick={() => setExpanded(expanded === p.id ? null : p.id)}
                  className="text-slate-400"
                >
                  {expanded === p.id ? (
                    <ChevronDown className="w-4 h-4" />
                  ) : (
                    <ChevronRight className="w-4 h-4" />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-800 truncate">{p.name}</div>
                  <div className="text-xs text-slate-500 truncate">
                    {p.address || '住所未登録'}
                    {p.acquired_price ? ` ／ 取得 ${yen(p.acquired_price)}` : ''}
                  </div>
                </div>
                <button onClick={() => setEditing(p)} className="p-1.5 text-slate-400 hover:text-slate-700">
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  onClick={() => void removeProperty(p)}
                  className="p-1.5 text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              {expanded === p.id && <UnitsPanel property={p} />}
            </li>
          ))}
        </ul>
      )}

      <PropertyModal
        value={editing}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null)
          await load()
          onChanged()
        }}
      />
    </div>
  )
}

// ---------------------- 部屋パネル ----------------------
function UnitsPanel({ property }: { property: Property }) {
  const { isAdmin } = useAuth()
  const [units, setUnits] = useState<Unit[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Partial<Unit> | null>(null)
  const [managing, setManaging] = useState<Unit | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const list = await unitsRepo.listByProperty(property.id)
      setUnits(list.sort(unitCompare)) // レントロールと同じ並び順
    } finally {
      setLoading(false)
    }
  }, [property.id])

  useEffect(() => {
    void load()
  }, [load])

  async function removeUnit(u: Unit) {
    if (!window.confirm(`部屋「${u.room}」を削除しますか？`)) return
    await unitsRepo.remove(u.id)
    await load()
  }

  return (
    <div className="border-t border-slate-100 px-4 py-3 bg-slate-50/60">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-slate-500">部屋（{units.length}）</span>
        <button
          onClick={() => setEditing({ property_id: property.id, status: '空室' })}
          className="flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
        >
          <Plus className="w-3.5 h-3.5" /> 部屋を追加
        </button>
      </div>
      {loading ? (
        <div className="text-xs text-slate-400 py-2">読み込み中…</div>
      ) : units.length === 0 ? (
        <div className="text-xs text-slate-400 py-2">部屋が未登録です。</div>
      ) : (
        <ul className="space-y-1">
          {units.map((u) => (
            <li key={u.id} className="flex items-center gap-2 text-sm py-1">
              <DoorOpen className="w-4 h-4 text-slate-400 shrink-0" />
              <span className="font-medium text-slate-700">{u.room}</span>
              <span className="text-xs text-slate-500">
                {u.layout} ／ 賃料 {yen(u.rent)}＋共益 {yen(u.kyoeki)}
              </span>
              <span className={'text-xs rounded-full px-2 py-0.5 ' + statusBadgeClass(u.status)}>
                {u.status}
              </span>
              <span className="flex-1" />
              {isAdmin && (
                <button
                  onClick={() => setManaging(u)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                  title="入居者管理"
                >
                  <Users className="w-3.5 h-3.5" />
                </button>
              )}
              <button onClick={() => setEditing(u)} className="p-1 text-slate-400 hover:text-slate-700">
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => void removeUnit(u)} className="p-1 text-slate-400 hover:text-rose-600">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <UnitModal
        value={editing}
        propertyId={property.id}
        property={property}
        // 号地物件（豊野町＝1〜3号地）だけ、号地別の物件概要を入力できるようにする
        lotProperty={isLotProperty(property, units)}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null)
          await load()
        }}
      />

      {managing && (
        <LeaseManager
          unit={managing}
          onClose={() => setManaging(null)}
          onChanged={() => void load()}
        />
      )}
    </div>
  )
}

// ---------------------- フォーム部品 ----------------------
function TextField({
  label,
  value,
  onChange,
  type = 'text',
}: {
  label: string
  value: string
  onChange: (v: string) => void
  type?: string
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
      />
    </div>
  )
}

/**
 * 賃料履歴を変えたあと、入金状況の月次記録（payment_records）の請求額を貼り直す。
 *
 * 記録がある月は物件情報にフォールバックしない設計なので、記録に固まっている
 * 請求額を上書きしない限り、履歴を直しても入金状況の表示は変わらない。
 * 触るのは請求額と判定だけで、入金額・契約者名・備考・滞納月数には手を付けない。
 * 対象は反映開始日の月以降だけ（それより前の月は当時の請求額のまま残す）。
 */
/** 'YYYY-MM' の当月値。適用開始月の既定値に使う */
function thisYm(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** 'YYYY-MM' → 'YYYY-MM-01'。effectiveRentKyoeki は対象月の1日と文字列比較するので、
 *  1日に揃えておけば「その月分から効く」がそのまま成り立つ。 */
function ymToDate(ym?: string | null): string | null {
  const m = String(ym ?? '').match(/^(\d{4})-(\d{2})$/)
  return m ? `${m[1]}-${m[2]}-01` : null
}

/** 日付を その月の1日 に丸める。契約開始日から「改定前の額の開始月」を作るのに使う */
function firstOfMonth(date?: string | null): string | null {
  const m = String(date ?? '').match(/^(\d{4})-(\d{2})/)
  return m ? `${m[1]}-${m[2]}-01` : null
}

/** 履歴一覧の表示。'2026-08-01' → '2026年8月分' */
function ymLabel(date: string): string {
  const m = String(date).match(/^(\d{4})-(\d{2})/)
  return m ? `${m[1]}年${Number(m[2])}月分` : String(date)
}

/** 'YYYY-MM-01' の前月を [年, 月] で返す */
function prevMonthOf(date: string): [number, number] {
  const [y, m] = String(date).slice(0, 10).split('-').map(Number)
  return m === 1 ? [y - 1, 12] : [y, m - 1]
}

const RENT_FIELD_LABEL: Record<RentField, string> = { rent: '賃料', kyoeki: '共益費', parking: '駐輪駐車' }
const rentFieldText = (field: RentField, v: unknown) =>
  field === 'parking' ? String(v ?? '') || '空欄' : yen(Number(v) || 0)

/** 返還金の自動値。レントロールの返還金（RentRoll.tsx の refundValue）と同じ規則：
 *  敷金があれば敷金、保証金なら保証金−解約引、どちらも無ければ入力済みの値 */
function autoRefund(p: Record<string, string>): string {
  const dep = Number(p.deposit) || 0
  const hosho = Number(p.hoshokin) || 0
  if (dep > 0) return String(dep)
  if (hosho > 0) return String(hosho - (Number(p.kaiyakubiki) || 0))
  return p.refund ?? ''
}

/**
 * 履歴1行の適用期間の表示。'2026年4月分 〜 2026年9月分' / '2026年10月分 〜 継続中'。
 *
 * 終了月は列として持たず「次の履歴の開始月の前月」から導く。履歴は「開始月が新しいほど
 * 優先」の階段なので、次の行が始まった時点でその行の期間は終わっている＝この導出で一致する。
 * 次の行が無い行＝いま効いている額なので「継続中」。
 */
function ymRangeLabel(from: string, nextFrom?: string): string {
  if (!nextFrom) return `${ymLabel(from)} 〜 継続中`
  const [y, m] = prevMonthOf(nextFrom)
  return `${ymLabel(from)} 〜 ${y}年${m}月分`
}

/** 物件モーダルの項目が増えたので、区切りの小見出しを入れて探しやすくする */
function FormSection({ title }: { title: string }) {
  return (
    <div className="pt-2 text-xs font-bold text-slate-500 border-b border-slate-200 pb-1">{title}</div>
  )
}

function numOrNull(v: string): number | null {
  if (v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

// ---------------------- 物件モーダル ----------------------
function PropertyModal({
  value,
  onClose,
  onSaved,
}: {
  value: Partial<Property> | null
  onClose: () => void
  onSaved: () => void
}) {
  const [f, setF] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isEdit = Boolean(value?.id)

  useEffect(() => {
    if (!value) return
    const s = (v: unknown) => (v == null ? '' : String(v))
    setF({
      name: value.name ?? '',
      address: value.address ?? '',
      chiban: value.chiban ?? '',
      access: value.access ?? '',
      type: value.type ?? '',
      main_use: value.main_use ?? '',
      structure: value.structure ?? '',
      built: value.built ?? '',
      inspection_date: value.inspection_date ?? '',
      land_area: s(value.land_area),
      building_area: s(value.building_area),
      standard_floor_area: s(value.standard_floor_area),
      max_height: s(value.max_height),
      zoning: value.zoning ?? '',
      bcr: s(value.bcr),
      far: s(value.far),
      fire_zone: value.fire_zone ?? '',
      height_district: value.height_district ?? '',
      road: value.road ?? '',
      unit_count_label: value.unit_count_label ?? '',
      parking: value.parking ?? '',
      parking_count: s(value.parking_count),
      basement: value.basement ?? '',
      building_cert: value.building_cert ?? '',
      building_cert_no: value.building_cert_no ?? '',
      inspection_cert: value.inspection_cert ?? '',
      mgmt_company: value.mgmt_company ?? '',
      mgmt_contact: value.mgmt_contact ?? '',
      mgmt_phone: value.mgmt_phone ?? '',
      acquired_date: value.acquired_date ?? '',
      acquired_price: s(value.acquired_price),
      sale_price: s(value.sale_price),
      loan_balance: s(value.loan_balance),
      notes: value.notes ?? '',
    })
    setError(null)
  }, [value])

  const set = (k: string) => (v: string) => setF((p) => ({ ...p, [k]: v }))

  async function save() {
    if (!f.name?.trim()) return setError('物件名を入力してください。')
    setSaving(true)
    try {
      const payload: Partial<Property> = {
        name: f.name.trim(),
        address: f.address || null,
        chiban: f.chiban || null,
        access: f.access || null,
        type: f.type || null,
        main_use: f.main_use || null,
        structure: f.structure || null,
        built: f.built || null,
        inspection_date: f.inspection_date || null,
        land_area: numOrNull(f.land_area),
        building_area: numOrNull(f.building_area),
        standard_floor_area: numOrNull(f.standard_floor_area),
        max_height: numOrNull(f.max_height),
        zoning: f.zoning || null,
        bcr: numOrNull(f.bcr),
        far: numOrNull(f.far),
        fire_zone: f.fire_zone || null,
        height_district: f.height_district || null,
        road: f.road || null,
        unit_count_label: f.unit_count_label || null,
        parking: f.parking || null,
        parking_count: numOrNull(f.parking_count),
        basement: f.basement || null,
        building_cert: f.building_cert || null,
        building_cert_no: f.building_cert_no || null,
        inspection_cert: f.inspection_cert || null,
        mgmt_company: f.mgmt_company || null,
        mgmt_contact: f.mgmt_contact || null,
        mgmt_phone: f.mgmt_phone || null,
        acquired_date: f.acquired_date || null,
        acquired_price: numOrNull(f.acquired_price),
        sale_price: numOrNull(f.sale_price),
        loan_balance: numOrNull(f.loan_balance),
        notes: f.notes || null,
      }
      if (isEdit && value?.id) await propertiesRepo.update(value.id, payload)
      else await propertiesRepo.create(payload)
      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={Boolean(value)}
      title={isEdit ? '物件の編集' : '物件の追加'}
      onClose={onClose}
      footer={
        <button
          onClick={() => void save()}
          disabled={saving}
          className="w-full rounded-xl bg-slate-900 text-white py-2.5 text-sm font-medium hover:bg-slate-800 disabled:opacity-60"
        >
          {saving ? '保存中…' : '保存する'}
        </button>
      }
    >
      <div className="space-y-3">
        <TextField label="物件名" value={f.name ?? ''} onChange={set('name')} />
        <TextField label="所在地（住居表示）" value={f.address ?? ''} onChange={set('address')} />
        <TextField label="地番" value={f.chiban ?? ''} onChange={set('chiban')} />
        <TextField label="交通" value={f.access ?? ''} onChange={set('access')} />

        <FormSection title="建物" />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="種別" value={f.type ?? ''} onChange={set('type')} />
          <TextField label="主要用途" value={f.main_use ?? ''} onChange={set('main_use')} />
        </div>
        <TextField label="構造・規模" value={f.structure ?? ''} onChange={set('structure')} />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="築年月（竣工）" value={f.built ?? ''} onChange={set('built')} />
          {/* 検査済証は年月までしか無く和暦管理なので、日付入力ではなくテキスト（例「昭和63年4月」） */}
          <TextField label="完了検査済日" value={f.inspection_date ?? ''} onChange={set('inspection_date')} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="土地面積（㎡・公簿）" value={f.land_area ?? ''} onChange={set('land_area')} type="number" />
          <TextField label="建物面積（㎡・公簿）" value={f.building_area ?? ''} onChange={set('building_area')} type="number" />
          <TextField label="基準階面積（㎡）" value={f.standard_floor_area ?? ''} onChange={set('standard_floor_area')} type="number" />
          <TextField label="最高高さ（m）" value={f.max_height ?? ''} onChange={set('max_height')} type="number" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="総戸数／区画数" value={f.unit_count_label ?? ''} onChange={set('unit_count_label')} />
          <TextField label="地下室有無" value={f.basement ?? ''} onChange={set('basement')} />
          <TextField label="駐車場" value={f.parking ?? ''} onChange={set('parking')} />
          <TextField label="駐車場台数" value={f.parking_count ?? ''} onChange={set('parking_count')} type="number" />
        </div>

        <FormSection title="法規" />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="用途地域" value={f.zoning ?? ''} onChange={set('zoning')} />
          <TextField label="前面道路" value={f.road ?? ''} onChange={set('road')} />
          <TextField label="建ぺい率（%）" value={f.bcr ?? ''} onChange={set('bcr')} type="number" />
          <TextField label="容積率（%）" value={f.far ?? ''} onChange={set('far')} type="number" />
          <TextField label="防火指定" value={f.fire_zone ?? ''} onChange={set('fire_zone')} />
          <TextField label="高度地区" value={f.height_district ?? ''} onChange={set('height_district')} />
          <TextField label="確認済証（有り/無し）" value={f.building_cert ?? ''} onChange={set('building_cert')} />
          <TextField label="検査済証（有り/無し）" value={f.inspection_cert ?? ''} onChange={set('inspection_cert')} />
        </div>
        <TextField label="建築確認番号" value={f.building_cert_no ?? ''} onChange={set('building_cert_no')} />

        <FormSection title="管理" />
        <TextField label="管理会社" value={f.mgmt_company ?? ''} onChange={set('mgmt_company')} />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="担当者" value={f.mgmt_contact ?? ''} onChange={set('mgmt_contact')} />
          <TextField label="担当者連絡先" value={f.mgmt_phone ?? ''} onChange={set('mgmt_phone')} />
        </div>

        <FormSection title="取得・売却" />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="取得日" value={f.acquired_date ?? ''} onChange={set('acquired_date')} type="date" />
          <TextField label="取得価格（円）" value={f.acquired_price ?? ''} onChange={set('acquired_price')} type="number" />
          {/* 物件概要書の利回りはこの想定売価を分母に使う（概要書の画面からも保存できる） */}
          <TextField label="想定売却価格（円）" value={f.sale_price ?? ''} onChange={set('sale_price')} type="number" />
          <TextField label="ローン残債（円）" value={f.loan_balance ?? ''} onChange={set('loan_balance')} type="number" />
        </div>

        <TextField label="メモ" value={f.notes ?? ''} onChange={set('notes')} />
        {error && (
          <div className="rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm p-3">{error}</div>
        )}
      </div>
    </Modal>
  )
}

// ---------------------- 部屋モーダル ----------------------
function UnitModal({
  value,
  propertyId,
  property,
  lotProperty,
  onClose,
  onSaved,
}: {
  value: Partial<Unit> | null
  propertyId: string
  property: Property
  /** 号地物件か（号地別の物件概要の入力欄を出すかどうか） */
  lotProperty: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const [f, setF] = useState<Record<string, string>>({})
  // 号地別の物件概要（units.spec）。空欄の項目は物件のスペックがそのまま概要書に出る
  const [spec, setSpec] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<RentHistory[]>([])
  const isEdit = Boolean(value?.id)

  useEffect(() => {
    if (!value) return
    setF({
      room: value.room ?? '',
      sort_order: value.sort_order != null ? String(value.sort_order) : '',
      layout: value.layout ?? '',
      area: value.area != null ? String(value.area) : '',
      use_type: value.use_type ?? '',
      tenant_type: value.tenant_type ?? '',
      tenant: value.tenant ?? '',
      tenant_kana: value.tenant_kana ?? '',
      rent: value.rent != null ? String(value.rent) : '',
      kyoeki: value.kyoeki != null ? String(value.kyoeki) : '',
      variation: value.variation ?? '',
      rent_apply_ym: thisYm(),
      // 終了月は既定で空欄＝「現在も続いている」。期間を区切りたいときだけ入れてもらう
      rent_end_ym: '',
      deposit: value.deposit != null ? String(value.deposit) : '',
      hoshokin: value.hoshokin != null ? String(value.hoshokin) : '',
      key_money: value.key_money != null ? String(value.key_money) : '',
      kaiyakubiki: value.kaiyakubiki != null ? String(value.kaiyakubiki) : '',
      refund: value.refund != null ? String(value.refund) : '',
      parking: value.parking ?? '',
      status: value.status ?? '空室',
      guarantor: value.guarantor ?? '',
      payment_method: value.payment_method ?? '',
      contract_start: value.contract_start ?? '',
      contract_end: value.contract_end ?? '',
      notes: value.notes ?? '',
    })
    const sp = (value.spec ?? {}) as Record<string, unknown>
    setSpec(
      Object.fromEntries(
        LOT_SPEC_FIELDS.map((fd) => [fd.key, sp[fd.key] != null ? String(sp[fd.key]) : '']),
      ),
    )
    setError(null)
    if (value.id) void rentHistoryRepo.listByUnit(value.id).then(setHistory)
    else setHistory([])
  }, [value])

  const setSpecField = (k: string) => (v: string) => setSpec((p) => ({ ...p, [k]: v }))

  const set = (k: string) => (v: string) => setF((p) => ({ ...p, [k]: v }))

  async function removeHistory(id: string) {
    if (!window.confirm('この賃料履歴を削除しますか？')) return
    const removed = history.find((h) => h.id === id)
    await rentHistoryRepo.remove(id)
    const rest = history.filter((h) => h.id !== id)
    setHistory(rest)
    // 履歴を消したら、その部屋の入金状況をマスタから作り直す
    if (removed && value?.id) {
      await resyncUnit({ id: value.id, property_id: propertyId })
    }
  }

  /**
   * 賃料・共益費・駐輪駐車の書き換え計画（lib/rentHistoryPlan.ts）。
   * 変えた項目だけを「開始月〜終了月（空欄＝現在も継続）」の中の全部の行に当てる。
   * 保存前の確認（画面が持っている履歴）と保存時（DBから読み直した履歴）の両方で使う。
   */
  function rentValuesNow(): { oldValues: RentValues; next: RentValues; start: string } {
    return {
      oldValues: {
        rent: Number(value?.rent) || 0,
        kyoeki: Number(value?.kyoeki) || 0,
        parking: value?.parking ?? null,
      },
      next: {
        rent: numOrNull(f.rent ?? '') ?? 0,
        kyoeki: numOrNull(f.kyoeki ?? '') ?? 0,
        parking: f.parking || null,
      },
      start: ymToDate(f.rent_apply_ym) ?? firstOfMonth(today())!,
    }
  }

  /** 履歴に当てる項目。新しい部屋は3項目とも、編集は「部屋の額から変えた項目」と
   *  「開始月に効いている履歴の額と入力欄の額が違う項目（gaps）」。
   *  後者を見ないと、同じ項目の2回目の変更（履歴を消して入れ直す・同じ額のまま開始月を
   *  前に直す）が請求額に出ない。 */
  function rentChangeFor(rows: RentHistory[]) {
    const { oldValues, next, start } = rentValuesNow()
    return changedRentFields({ history: rows, current: oldValues, next, startDate: start, isNew: !isEdit })
  }

  function rentPlanFor(rows: RentHistory[]) {
    const { oldValues, start } = rentValuesNow()
    return planRentHistoryEdit({
      history: rows,
      fallback: oldValues,
      changed: rentChangeFor(rows).changed,
      startDate: start,
      endDate: ymToDate((f.rent_end_ym ?? '').trim()),
      baseDate: firstOfMonth(value?.contract_start),
    })
  }

  async function save() {
    if (!f.room?.trim()) return setError('号室を入力してください。')

    // 適用期間のチェック。終了月は「その月分まで」の意味で、翌月から改定前の額に戻す。
    const endYm = (f.rent_end_ym ?? '').trim()
    if (endYm) {
      if (!(f.rent_apply_ym ?? '').trim()) {
        return setError('適用終了月を入れるときは、適用開始月も選んでください。')
      }
      if (endYm < (f.rent_apply_ym ?? '')) {
        return setError('適用終了月は、適用開始月と同じ月かそれ以降にしてください。')
      }
      // 終了したあと戻す額が無いと請求額が0円になってしまうので、先に止める。
      if (!isEdit) {
        return setError(
          '新しく追加する部屋には適用終了月を設定できません（終了後に戻す額が無いため）。いったん保存してから編集してください。',
        )
      }
      if ((Number(value?.rent) || 0) + (Number(value?.kyoeki) || 0) <= 0 && history.length === 0) {
        return setError('期間の終了後に戻す賃料が分かりません。適用終了月は空欄にしてください。')
      }
    }

    // 「空室」に変えた＝退去が確定した時点。契約者まわりの情報を消す。
    // 賃料・共益費・駐輪駐車は次の募集条件としてそのまま使うので残す
    // （消してしまうと満室想定や過去月の請求額の計算材料が無くなる）。
    const movedOut = isEdit && f.status === '空室' && (value?.status ?? '') !== '空室'
    if (movedOut) {
      const ok = window.confirm(
        `${f.room} を空室にします。

契約者名・読み方・入居者属性・保証会社・支払方法・契約期間を消去します。
賃料・共益費・駐輪駐車は残します（次の募集条件として使うため）。

よろしいですか？`,
      )
      if (!ok) return
    }

    // 入力欄の額は部屋の額のままでも、開始月に効いている賃料履歴の額と違うことがある
    // （履歴の行を消したあと・同じ額のまま開始月を前に直すとき）。請求額は履歴から出るので、
    // そのときは開始月から入力欄の額で履歴を書く。金額を打ち直していないのに請求額が
    // 変わるので、保存する前に中身を見せて確かめる。
    if (isEdit && history.length > 0) {
      const { gaps } = rentChangeFor(history)
      if (gaps.length > 0) {
        const start = ymToDate(f.rent_apply_ym) ?? firstOfMonth(today())!
        const lines = gaps.map(
          (g) => `・${RENT_FIELD_LABEL[g.field]}：${rentFieldText(g.field, g.before)} → ${rentFieldText(g.field, g.after)}`,
        )
        const ok = window.confirm(
          `${ymLabel(start)}分の請求に使う額（賃料履歴）が、入力欄の額と違います。\n\n${lines.join('\n')}\n\n` +
            `${ymLabel(start)}分から入力欄の額で請求します（入金状況の請求額も作り直します）。よろしいですか？`,
        )
        if (!ok) return
      }
    }

    // 開始月より後ろにある履歴の行も、期間に入っていれば同じ項目が書き換わる。
    // 後から入れた改定を黙って上書きしないよう、保存する前に中身を見せて確かめる。
    if (isEdit && history.length > 0) {
      const start = ymToDate(f.rent_apply_ym) ?? firstOfMonth(today())!
      const later = rentPlanFor(history).updates.filter((u) => u.effective_date > start)
      if (later.length > 0) {
        const lines = later.map(
          (u) =>
            `・${ymLabel(u.effective_date)}〜：` +
            (Object.keys(u.patch) as RentField[])
              .map((k) => `${RENT_FIELD_LABEL[k]} ${rentFieldText(k, u.before[k])} → ${rentFieldText(k, u.patch[k])}`)
              .join('、'),
        )
        const ok = window.confirm(
          `次の履歴も期間に入っているので、同じように書き換えます。\n\n${lines.join('\n')}\n\nよろしいですか？`,
        )
        if (!ok) return
      }
    }

    setSaving(true)
    try {
      const newRent = numOrNull(f.rent) ?? 0
      const newKyoeki = numOrNull(f.kyoeki) ?? 0
      const newParking = f.parking || null
      // 部屋の額から変えた項目に加えて、開始月の賃料履歴の額と違う項目も「変更」に数える
      const rentChanged = Object.keys(rentChangeFor(history).changed).length > 0
      // 履歴を1行書くかどうか。金額がどれも入っていない部屋（停止中など）は履歴を作らない
      const willWriteHistory = rentChanged && (newRent > 0 || newKyoeki > 0 || Boolean(newParking))
      // 適用期間は履歴を書くときの設定なので、金額を変えずに終了月だけ入れても効かない。
      // 黙って無視すると「入力したのに反映されない」になるので、ここで理由を出して止める。
      if (endYm && !willWriteHistory) {
        return setError(
          '適用期間は、賃料・共益費・駐輪駐車の金額を変えたときの設定です。金額を変えずに期間だけ直したいときは、下の履歴一覧から不要な行を削除してください。',
        )
      }

      const payload: Partial<Unit> = {
        property_id: propertyId,
        room: f.room.trim(),
        sort_order: numOrNull(f.sort_order),
        layout: f.layout || null,
        area: numOrNull(f.area),
        use_type: f.use_type || null,
        tenant_type: movedOut ? null : f.tenant_type || null,
        tenant: movedOut ? null : f.tenant || null,
        tenant_kana: movedOut ? null : f.tenant_kana || null,
        rent: newRent,
        kyoeki: newKyoeki,
        variation: f.variation || null,
        deposit: numOrNull(f.deposit) ?? 0,
        hoshokin: numOrNull(f.hoshokin),
        key_money: numOrNull(f.key_money) ?? 0,
        kaiyakubiki: numOrNull(f.kaiyakubiki),
        refund: numOrNull(f.refund),
        parking: f.parking || null,
        status: f.status || '空室',
        guarantor: movedOut ? null : f.guarantor || null,
        payment_method: movedOut ? null : f.payment_method || null,
        contract_start: movedOut ? null : f.contract_start || null,
        contract_end: movedOut ? null : f.contract_end || null,
        notes: f.notes || null,
      }

      // 号地物件だけ、号地別の物件概要を持たせる。入力のある項目だけ入れる
      // （空欄の項目は物件のスペックが概要書にそのまま出る）。
      if (lotProperty) {
        const out: Record<string, unknown> = {}
        for (const fd of LOT_SPEC_FIELDS) {
          const raw = (spec[fd.key] ?? '').trim()
          if (!raw) continue
          out[fd.key] = fd.type === 'number' ? Number(raw) : raw
        }
        payload.spec = Object.keys(out).length > 0 ? (out as UnitSpec) : null
      }

      // 号室を変えたときは、月次記録（payment_records）も新しい号室名へ移す。
      // 記録のキーは (物件, 号室, 年, 月) で unit_id を持たないため、部屋だけ改名すると
      // その部屋の入金状況・滞納一覧の記録が丸ごと消えたように見える。
      const oldRoom = (value?.room ?? '').trim()
      const newRoom = payload.room!
      if (isEdit && oldRoom && oldRoom !== newRoom) {
        // 変更先の号室に既に記録があると主キーがぶつかるので、勝手に混ぜずに止める
        if ((await paymentRecordsRepo.countByRoom(propertyId, newRoom)) > 0) {
          return setError(
            `号室「${newRoom}」には既に入金状況の記録があります。先にそちらを整理してから号室を変更してください。`,
          )
        }
        await paymentRecordsRepo.renameRoom(propertyId, oldRoom, newRoom)
      }

      let unitId = value?.id
      if (isEdit && unitId) await unitsRepo.update(unitId, payload)
      else unitId = (await unitsRepo.create(payload)).id

      // 入金状況の月次記録のうち「契約者名が未入力」のものだけ、ここで
      // 入力した契約者情報を反映する。既に契約者名が入っている記録
      // （前の入居者の分など）には触らない——過去の履歴を保護するため。
      // 保証会社は判定（保証会社入金済）と滞納一覧の表示に使う。契約者名と同じ扱いで、
      // 保証会社欄が空のままの記録だけを埋める。
      if (payload.guarantor) {
        await paymentRecordsRepo.fillMissingGuarantor(propertyId, payload.room!, payload.guarantor)
      }

      if (payload.tenant) {
        await paymentRecordsRepo.fillMissingTenant(
          propertyId,
          payload.room!,
          payload.tenant,
          payload.tenant_type ?? null,
          payload.tenant_kana ?? null,
        )

        // 契約者名・読み方・属性を書き換えたときは、今の契約の期間ぶんの記録もそろえる。
        // 「パナソニック」を「株式会社パナソニック」に直したのに入金状況が古い表記のまま、
        // という食い違いを無くすため（ユーザー指定）。
        //   ・入居開始日がある部屋 … その年月以降の記録をまとめて新しい名前にする。
        //     それより前は前の入居者の記録なので触らない。表記ゆれがあっても期間で切るので直る。
        //   ・入居開始日が無い部屋 … 期間を切れないので、前の名前と一致する記録だけ差し替える。
        const nameChanged =
          isEdit &&
          ((value?.tenant ?? '') !== (payload.tenant ?? '') ||
            (value?.tenant_kana ?? '') !== (payload.tenant_kana ?? '') ||
            (value?.tenant_type ?? '') !== (payload.tenant_type ?? ''))
        if (nameChanged) {
          const start = payload.contract_start ?? ''
          const sy = Number(start.slice(0, 4))
          const sm = Number(start.slice(5, 7))
          if (sy && sm) {
            await paymentRecordsRepo.syncTenantFrom(
              propertyId, payload.room!, sy, sm,
              payload.tenant, payload.tenant_type ?? null, payload.tenant_kana ?? null,
            )
          } else if (value?.tenant) {
            await paymentRecordsRepo.renameTenant(
              propertyId, payload.room!, value.tenant, payload.tenant,
              payload.tenant_type ?? null, payload.tenant_kana ?? null,
            )
          }
          // 入金状況の契約者名は、入退去シートの控え（move_events.tenant）が部屋の値より優先される
          // （lib/derive.ts）。いまの入居の控えも直さないと、直後の再計算で古い名前に戻る。
          // 触るのは「最後の入居で、その後に退去が無く、控えが空か前の名前のまま」のものだけ。
          if (unitId) {
            const moves = await moveEventsRepo.listByUnitIds([unitId])
            const dateOfMove = (e: MoveEvent) => String(e.actual_date ?? e.scheduled_date ?? e.created_at ?? '')
            const lastIn = moves
              .filter((e) => e.kind === '入居')
              .sort((a, b) => dateOfMove(b).localeCompare(dateOfMove(a)))[0]
            const outAfter = lastIn && moves.some((e) => e.kind === '退去' && dateOfMove(e) >= dateOfMove(lastIn))
            if (lastIn && !outAfter && (!lastIn.tenant || lastIn.tenant === value?.tenant)) {
              await moveEventsRepo.save({
                id: lastIn.id,
                unit_id: lastIn.unit_id,
                kind: lastIn.kind,
                tenant: payload.tenant,
                tenant_kana: payload.tenant_kana ?? null,
              })
            }
          }
        }
      }

      if (willWriteHistory) {
        // 変えた項目だけを「開始月〜終了月」の中の全部の行に当てる（lib/rentHistoryPlan.ts）。
        // 開始月に1行足すだけだと後ろの行が勝って途中で切れ、変えていない項目まで入力欄の値で
        // 上書きされていた。改定前の額の行・終了月の翌月に戻す行・同じ月の重なりの整理もここで行う。
        const before = isEdit ? await rentHistoryRepo.listByUnit(unitId) : []
        const plan = rentPlanFor(before)
        await saveRentHistoryPlan(unitId, plan)

        // 部屋の現在値は「今月に効いている額」にそろえる。開始月が未来のときや、終了月を
        // 入れた一時的な変更では、入力した額ではなく今月の額が現在値になる。
        const now = new Date()
        const cur = effectiveRentKyoeki(
          { ...payload, id: unitId } as Unit,
          applyRentHistoryPlan(before, plan, unitId),
          now.getFullYear(),
          now.getMonth() + 1,
        )
        // 履歴の駐輪駐車が空欄の行（古い基準行など）では、部屋の駐輪駐車を消さずに残す
        const curParking = cur.parking ?? newParking
        if (cur.rent !== newRent || cur.kyoeki !== newKyoeki || curParking !== newParking) {
          await unitsRepo.update(unitId, { rent: cur.rent, kyoeki: cur.kyoeki, parking: curParking })
        }
      }
      // 賃料・共益費を変えたら、変動値も元家賃との差額にそろえる（元家賃比較のある物件だけ）
      if (isEdit && unitId) {
        const oldRent = Number(value?.rent) || 0
        const oldKyoeki = Number(value?.kyoeki) || 0
        const saved = await unitsRepo.getById(unitId)
        if (saved && ((Number(saved.rent) || 0) !== oldRent || (Number(saved.kyoeki) || 0) !== oldKyoeki)) {
          await syncVariation(unitId)
        }
      }
      // 部屋の情報・賃料履歴を直したら、入金状況の月次記録をマスタから作り直す。
      // 請求額・契約者名・保証会社・判定がここで全部つながる（手で直した値は残る）。
      if (unitId) await resyncUnit({ id: unitId, property_id: propertyId })

      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={Boolean(value)}
      title={isEdit ? '部屋の編集' : '部屋の追加'}
      onClose={onClose}
      footer={
        <button
          onClick={() => void save()}
          disabled={saving}
          className="w-full rounded-xl bg-slate-900 text-white py-2.5 text-sm font-medium hover:bg-slate-800 disabled:opacity-60"
        >
          {saving ? '保存中…' : '保存する'}
        </button>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <TextField label="号室" value={f.room ?? ''} onChange={set('room')} />
          <TextField label="間取り" value={f.layout ?? ''} onChange={set('layout')} />
        </div>
        <TextField
          label="表示順（小さいほど上。空欄は自動＝階数順）"
          value={f.sort_order ?? ''}
          onChange={set('sort_order')}
          type="number"
        />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">用途</label>
            <select
              value={f.use_type ?? ''}
              onChange={(e) => set('use_type')(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="">未設定</option>
              {USE_TYPES.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">入居者属性</label>
            <select
              value={f.tenant_type ?? ''}
              onChange={(e) => set('tenant_type')(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="">未設定</option>
              <option value="個人">個人</option>
              <option value="法人">法人</option>
              <option value="企業">企業</option>
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="契約者名（漢字/英字）" value={f.tenant ?? ''} onChange={set('tenant')} />
          <TextField label="読み方（カナ）" value={f.tenant_kana ?? ''} onChange={set('tenant_kana')} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="面積（㎡）" value={f.area ?? ''} onChange={set('area')} type="number" />
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">状況</label>
            <select
              value={f.status ?? '空室'}
              onChange={(e) => set('status')(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              {UNIT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="賃料（円）" value={f.rent ?? ''} onChange={set('rent')} type="number" />
          <TextField label="共益費（円）" value={f.kyoeki ?? ''} onChange={set('kyoeki')} type="number" />
        </div>
        <TextField label="変動値（家賃変動・自由入力）" value={f.variation ?? ''} onChange={set('variation')} />
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">
            適用期間（この賃料・共益費・駐輪駐車がいつからいつまでか）
          </label>
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label="開始月（この月分から）"
              value={f.rent_apply_ym ?? ''}
              onChange={set('rent_apply_ym')}
              type="month"
            />
            <TextField
              label="終了月（この月分まで／空欄＝現在も継続）"
              value={f.rent_end_ym ?? ''}
              onChange={set('rent_end_ym')}
              type="month"
            />
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            例：2026年8月分から値上げ → 開始 2026-08・終了は空欄。7月以前の請求額と収支表は変わりません。
            過去の月を選べば遡って直せます（入金状況・収支表の請求額も作り直します）。
            <br />
            変えた項目だけを期間の中の全部の月に当てます。期間の中に後ろの履歴があれば、その行の同じ項目も書き換えます。
            <br />
            金額を打ち直さなくても、開始月の請求額（下の履歴）と入力欄の額が違えば、開始月から入力欄の額に直します（保存の前に確認が出ます）。
            <br />
            終了月を入れると、その翌月分から改定前の額に自動で戻ります（一時的な減額・免除など）。
          </p>
          {history.length > 0 && (
            <div className="mt-2 rounded-lg border border-slate-200 divide-y divide-slate-100">
              {/* history は開始月の降順。1つ手前（＝1つ新しい行）の開始月が、この行の終了月になる */}
              {history.map((h, i) => (
                <div key={h.id} className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-600">
                  <span className="w-44 shrink-0">
                    {ymRangeLabel(h.effective_date, history[i - 1]?.effective_date)}
                  </span>
                  <span className="flex-1">
                    賃料 {yen(h.rent)}／共益費 {yen(h.kyoeki)}
                    {h.parking && `／駐輪駐車 ${h.parking}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => void removeHistory(h.id)}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label="敷金（円）"
            value={f.deposit ?? ''}
            onChange={(v) => setF((p) => ({ ...p, deposit: v, refund: autoRefund({ ...p, deposit: v }) }))}
            type="number"
          />
          <TextField
            label="保証金（円）"
            value={f.hoshokin ?? ''}
            onChange={(v) => setF((p) => ({ ...p, hoshokin: v, refund: autoRefund({ ...p, hoshokin: v }) }))}
            type="number"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="礼金（円）" value={f.key_money ?? ''} onChange={set('key_money')} type="number" />
          <TextField
            label="解約引（円）"
            value={f.kaiyakubiki ?? ''}
            onChange={(v) => setF((p) => ({ ...p, kaiyakubiki: v, refund: autoRefund({ ...p, kaiyakubiki: v }) }))}
            type="number"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="返還金（円・敷金と連動）" value={f.refund ?? ''} onChange={set('refund')} type="number" />
          <TextField label="駐輪場・駐車場" value={f.parking ?? ''} onChange={set('parking')} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="保証会社" value={f.guarantor ?? ''} onChange={set('guarantor')} />
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">支払方法</label>
            <select
              value={f.payment_method ?? ''}
              onChange={(e) => set('payment_method')(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="">未設定</option>
              {PAYMENT_METHODS.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
              {/* 移行前の自由入力（「日本管理サポート㈱から毎月入金」など）を消さないため、
                  選択肢に無い現在値はそのまま候補に残す。選び直せば新しい表記になる。 */}
              {f.payment_method && !PAYMENT_METHODS.includes(f.payment_method as never) && (
                <option value={f.payment_method}>{f.payment_method}（旧表記）</option>
              )}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              {f.payment_method === '保証会社'
                ? '通帳には保証会社名が出るため、金額で照合します。会社名は左の「保証会社」に入れてください。'
                : f.payment_method === '振込'
                  ? '通帳の契約者名（カナ）で照合します。読み方が未入力だと突き合わせられません。'
                  : '通帳・PDFの自動読み取りで、契約者名で照合するか金額で照合するかの判断に使います。'}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="入居開始日" value={f.contract_start ?? ''} onChange={set('contract_start')} type="date" />
          <TextField label="契約満了" value={f.contract_end ?? ''} onChange={set('contract_end')} type="date" />
        </div>
        <TextField label="メモ（備考）" value={f.notes ?? ''} onChange={set('notes')} />

        {/* 号地別の物件概要。豊野町のように1棟ずつ独立した戸建てを1物件にまとめている
            物件でだけ出す。物件概要書の号地タブ（概要）はここの値を優先して出し、
            空欄の項目は物件側のスペックがそのまま出る。 */}
        {lotProperty && (
          <details className="rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2">
            <summary className="cursor-pointer text-xs font-semibold text-slate-600">
              号地別の物件概要（売買資料用）
              {lotNumberOf(property.name, f.room) != null &&
                `　— ${lotName(property.name, lotNumberOf(property.name, f.room)!)}`}
            </summary>
            <p className="mt-2 text-[11px] text-slate-500">
              物件概要書の号地タブに出す項目です。空欄にしておくと {property.name} 全体に登録した
              スペックがそのまま出ます。号地ごとに違うところ（土地・建物面積、確認番号など）だけ
              入れてください。
            </p>
            <div className="mt-2 grid grid-cols-2 gap-3">
              {LOT_SPEC_FIELDS.map((fd) => (
                <TextField
                  key={fd.key}
                  label={fd.label}
                  value={spec[fd.key] ?? ''}
                  onChange={setSpecField(fd.key)}
                  type={fd.type === 'number' ? 'number' : undefined}
                />
              ))}
            </div>
          </details>
        )}
        {error && (
          <div className="rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm p-3">{error}</div>
        )}
      </div>
    </Modal>
  )
}
