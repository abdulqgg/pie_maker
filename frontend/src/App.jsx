import { useDeferredValue, useEffect, useState } from 'react'

import './app.css'

const API_BASE = 'http://localhost:8000'
const TOTAL_BPS = 10000
const DRAFT_STORAGE_PREFIX = 'pie-maker-draft:'
const HOLDING_COLORS = ['#38bdf8', '#22c55e', '#eab308', '#fb7185', '#a78bfa', '#f97316', '#14b8a6', '#94a3b8']

function formatNumber(value, digits = 2) {
  return Number(value ?? 0).toLocaleString('en-GB', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

function formatSignedNumber(value, digits = 2) {
  const amount = Number(value ?? 0)
  const prefix = amount > 0 ? '+' : ''
  return `${prefix}${formatNumber(amount, digits)}`
}

function formatPercent(value) {
  return `${(Number(value ?? 0) * 100).toFixed(2)}%`
}

function formatSignedPercent(value) {
  const amount = Number(value ?? 0) * 100
  const prefix = amount > 0 ? '+' : ''
  return `${prefix}${amount.toFixed(2)}%`
}

function formatPercentFromBps(weightBps) {
  return (Number(weightBps ?? 0) / 100).toFixed(2)
}

function formatSignedPercentFromBps(weightBps) {
  const amount = Number(weightBps ?? 0) / 100
  const prefix = amount > 0 ? '+' : ''
  return `${prefix}${amount.toFixed(2)}%`
}

function clampBps(weightBps) {
  return Math.max(0, Math.min(TOTAL_BPS, Number.isFinite(weightBps) ? weightBps : 0))
}

function shareToBps(share) {
  return clampBps(Math.round(Number(share ?? 0) * TOTAL_BPS))
}

function percentToBps(percent) {
  return clampBps(Math.round(Number(percent ?? 0) * 100))
}

function bpsToShare(weightBps) {
  return Number((weightBps / TOTAL_BPS).toFixed(4))
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function draftStorageKey(pieId) {
  return `${DRAFT_STORAGE_PREFIX}${pieId}`
}

function loadDraft(pieId) {
  const raw = window.localStorage.getItem(draftStorageKey(pieId))
  if (!raw) return null

  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function saveDraft(pieId, draft) {
  window.localStorage.setItem(
    draftStorageKey(pieId),
    JSON.stringify({
      savedAt: new Date().toISOString(),
      draft,
    }),
  )
}

function clearDraft(pieId) {
  window.localStorage.removeItem(draftStorageKey(pieId))
}

function distributeEvenly(items, targetTotalBps) {
  if (!items.length) return []

  const base = Math.floor(targetTotalBps / items.length)
  const remainder = targetTotalBps - base * items.length

  return items.map((item, index) => ({
    ...item,
    weightBps: base + (index < remainder ? 1 : 0),
  }))
}

function distributeProportionally(items, targetTotalBps) {
  if (!items.length) return []

  const currentTotal = items.reduce((sum, item) => sum + item.weightBps, 0)
  if (currentTotal <= 0) {
    return distributeEvenly(items, targetTotalBps)
  }

  const provisional = items.map((item) => ({
    ...item,
    exactWeight: (item.weightBps / currentTotal) * targetTotalBps,
  }))

  const flooredWeights = provisional.map((item) => Math.floor(item.exactWeight))
  let remainder = targetTotalBps - flooredWeights.reduce((sum, value) => sum + value, 0)

  const byFraction = provisional
    .map((item, index) => ({
      index,
      fraction: item.exactWeight - flooredWeights[index],
      ticker: item.ticker,
    }))
    .sort((left, right) => right.fraction - left.fraction || left.ticker.localeCompare(right.ticker))

  while (remainder > 0 && byFraction.length) {
    const candidate = byFraction.shift()
    flooredWeights[candidate.index] += 1
    remainder -= 1
  }

  return items.map((item, index) => ({
    ...item,
    weightBps: flooredWeights[index],
  }))
}

function rebalanceUnlockedInstruments(instruments, strategy) {
  const locked = instruments.filter((instrument) => instrument.locked)
  const unlocked = instruments.filter((instrument) => !instrument.locked)
  const lockedTotal = locked.reduce((sum, instrument) => sum + instrument.weightBps, 0)
  const remaining = TOTAL_BPS - lockedTotal

  if (!unlocked.length || remaining < 0) {
    return instruments
  }

  const redistributed =
    strategy === 'equal'
      ? distributeEvenly(unlocked, remaining)
      : distributeProportionally(unlocked, remaining)

  const redistributedByTicker = new Map(redistributed.map((instrument) => [instrument.ticker, instrument]))
  return instruments.map((instrument) => redistributedByTicker.get(instrument.ticker) ?? instrument)
}

function metadataMap(instruments) {
  return Object.fromEntries(
    (instruments ?? []).map((instrument) => [
      instrument.ticker,
      {
        ticker: instrument.ticker,
        name: instrument.name,
        shortName: instrument.shortName,
        type: instrument.type,
        currencyCode: instrument.currencyCode,
      },
    ]),
  )
}

function buildDraftFromPie(pie, instrumentMetadata = {}) {
  const instruments = (pie.instruments ?? []).map((instrument) => {
    const metadata = instrumentMetadata[instrument.ticker] ?? {}

    return {
      ticker: instrument.ticker,
      name: metadata.name || metadata.shortName || instrument.ticker,
      shortName: metadata.shortName || '',
      type: metadata.type || '',
      currencyCode: metadata.currencyCode || '',
      currentShare: Number(instrument.currentShare ?? 0),
      ownedQuantity: Number(instrument.ownedQuantity ?? 0),
      weightBps: shareToBps(instrument.expectedShare),
      issues: Array.isArray(instrument.issues) ? instrument.issues : [],
      locked: false,
      value: Number(instrument.result?.priceAvgValue ?? 0),
      investedValue: Number(instrument.result?.priceAvgInvestedValue ?? 0),
      pnl: Number(instrument.result?.priceAvgResult ?? 0),
      pnlPct: Number(instrument.result?.priceAvgResultCoef ?? 0),
    }
  })

  return {
    settings: {
      name: pie.settings?.name ?? '',
      dividendCashAction: pie.settings?.dividendCashAction ?? 'REINVEST',
      goal: pie.settings?.goal ?? '',
      endDate: pie.settings?.endDate ? pie.settings.endDate.slice(0, 10) : '',
      icon: pie.settings?.icon ?? '',
    },
    instruments,
  }
}

function mergeSavedDraft(liveDraft, savedDraft) {
  if (!savedDraft?.draft) return liveDraft

  const liveByTicker = new Map(liveDraft.instruments.map((instrument) => [instrument.ticker, instrument]))
  const mergedInstruments = []
  const seenTickers = new Set()

  for (const savedInstrument of savedDraft.draft.instruments ?? []) {
    const liveInstrument = liveByTicker.get(savedInstrument.ticker)
    mergedInstruments.push({
      ...(liveInstrument ?? {
        currentShare: 0,
        ownedQuantity: 0,
        issues: [],
        value: 0,
        investedValue: 0,
        pnl: 0,
        pnlPct: 0,
      }),
      ...savedInstrument,
      issues: liveInstrument?.issues ?? savedInstrument.issues ?? [],
      currentShare: liveInstrument?.currentShare ?? savedInstrument.currentShare ?? 0,
      ownedQuantity: liveInstrument?.ownedQuantity ?? savedInstrument.ownedQuantity ?? 0,
      value: liveInstrument?.value ?? savedInstrument.value ?? 0,
      investedValue: liveInstrument?.investedValue ?? savedInstrument.investedValue ?? 0,
      pnl: liveInstrument?.pnl ?? savedInstrument.pnl ?? 0,
      pnlPct: liveInstrument?.pnlPct ?? savedInstrument.pnlPct ?? 0,
    })
    seenTickers.add(savedInstrument.ticker)
  }

  for (const liveInstrument of liveDraft.instruments) {
    if (!seenTickers.has(liveInstrument.ticker)) {
      mergedInstruments.push(liveInstrument)
    }
  }

  return {
    settings: {
      ...liveDraft.settings,
      ...savedDraft.draft.settings,
    },
    instruments: mergedInstruments,
  }
}

async function fetchJson(url, options = {}) {
  const normalizedOptions =
    !options.method || options.method === 'GET'
      ? {
          cache: 'no-store',
          ...options,
        }
      : options

  const response = await fetch(url, normalizedOptions)
  const text = await response.text()
  let data = null

  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { detail: text }
    }
  }

  if (!response.ok) {
    throw new Error(data?.detail || `Request failed with HTTP ${response.status}`)
  }

  return data
}

function numberTone(value) {
  const amount = Number(value ?? 0)
  if (amount > 0) return 'positive'
  if (amount < 0) return 'negative'
  return 'neutral'
}

function getPieReturn(pie) {
  return Number(pie?.result?.priceAvgResultCoef ?? 0)
}

function getPiePnl(pie) {
  return Number(pie?.result?.priceAvgResult ?? 0)
}

function getSegmentColor(index) {
  return HOLDING_COLORS[index % HOLDING_COLORS.length]
}

function MetricCard({ label, value, detail, tone = 'neutral' }) {
  return (
    <div className="metric-card">
      <div className="metric-label">{label}</div>
      <div className={`metric-value tone-${tone} numeric`}>{value}</div>
      {detail ? <div className="metric-detail">{detail}</div> : null}
    </div>
  )
}

function StackedBar({ items, valueKey }) {
  const total = items.reduce((sum, item) => sum + Number(item[valueKey] ?? 0), 0)

  if (total <= 0) {
    return <div className="stacked-track empty" />
  }

  return (
    <div className="stacked-track">
      {items.map((item, index) => {
        const amount = Number(item[valueKey] ?? 0)
        if (amount <= 0) return null

        return (
          <span
            key={`${item.ticker}-${valueKey}`}
            className="stacked-segment"
            style={{
              width: `${(amount / total) * 100}%`,
              background: getSegmentColor(index),
            }}
            title={`${item.ticker}: ${valueKey === 'weightBps' ? formatPercentFromBps(amount) : formatPercent(amount)}`}
          />
        )
      })}
    </div>
  )
}

function AllocationOverview({ instruments }) {
  const topTarget = [...instruments].sort((left, right) => right.weightBps - left.weightBps).slice(0, 8)
  const topCurrent = [...instruments].sort((left, right) => right.currentShare - left.currentShare).slice(0, 8)

  return (
    <div className="stack-gap">
      <div className="panel-title-row">
        <h3>Allocation</h3>
        <span className="panel-note">Target vs live weight</span>
      </div>

      <div className="chart-label">Target mix</div>
      <StackedBar items={topTarget} valueKey="weightBps" />

      <div className="chart-label">Current mix</div>
      <StackedBar items={topCurrent} valueKey="currentShare" />

      <div className="legend-list">
        {topTarget.map((instrument, index) => (
          <div key={instrument.ticker} className="legend-row">
            <span className="legend-chip" style={{ background: getSegmentColor(index) }} />
            <span className="legend-name">{instrument.ticker}</span>
            <span className="legend-values numeric">
              {formatPercentFromBps(instrument.weightBps)}% target / {(instrument.currentShare * 100).toFixed(2)}% live
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

function DriftMonitor({ instruments }) {
  const rows = [...instruments]
    .map((instrument) => ({
      ...instrument,
      driftBps: instrument.weightBps - shareToBps(instrument.currentShare),
    }))
    .sort((left, right) => Math.abs(right.driftBps) - Math.abs(left.driftBps))
    .slice(0, 6)

  const maxDrift = Math.max(...rows.map((row) => Math.abs(row.driftBps)), 1)

  return (
    <div className="stack-gap">
      <div className="panel-title-row">
        <h3>Drift monitor</h3>
        <span className="panel-note">Largest gaps from target</span>
      </div>

      <div className="compact-list">
        {rows.map((row) => (
          <div key={row.ticker} className="mini-row">
            <div className="mini-row-head">
              <span>{row.ticker}</span>
              <span className={`numeric tone-${numberTone(row.driftBps)}`}>
                {formatSignedPercentFromBps(row.driftBps)}
              </span>
            </div>
            <div className="bar-shell">
              <span
                className={`bar-fill tone-${numberTone(row.driftBps)}`}
                style={{ width: `${(Math.abs(row.driftBps) / maxDrift) * 100}%` }}
              />
            </div>
            <div className="mini-row-foot numeric">
              {formatPercentFromBps(row.weightBps)}% target / {(row.currentShare * 100).toFixed(2)}% live
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function PerformancePanel({ instruments }) {
  const rows = [...instruments]
    .sort((left, right) => Math.abs(right.pnlPct) - Math.abs(left.pnlPct))
    .slice(0, 6)
  const maxReturn = Math.max(...rows.map((row) => Math.abs(row.pnlPct)), 0.01)

  return (
    <div className="stack-gap">
      <div className="panel-title-row">
        <h3>Performance</h3>
        <span className="panel-note">Largest movers in the pie</span>
      </div>

      <div className="compact-list">
        {rows.map((row) => (
          <div key={row.ticker} className="mini-row">
            <div className="mini-row-head">
              <span>{row.ticker}</span>
              <span className={`numeric tone-${numberTone(row.pnlPct)}`}>{formatSignedPercent(row.pnlPct)}</span>
            </div>
            <div className="bar-shell">
              <span
                className={`bar-fill tone-${numberTone(row.pnlPct)}`}
                style={{ width: `${(Math.abs(row.pnlPct) / maxReturn) * 100}%` }}
              />
            </div>
            <div className="mini-row-foot numeric">
              {formatSignedNumber(row.pnl)} P/L on {formatNumber(row.value)} current value
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function StatusPill({ status }) {
  return <span className={`status-pill status-${String(status || 'neutral').toLowerCase()}`}>{status || 'NO_STATUS'}</span>
}

function PieList({ pies, selectedId, onSelectPie }) {
  if (!pies.length) {
    return <div className="empty-state">No pies found.</div>
  }

  return (
    <div className="watchlist">
      {pies.map((pie) => {
        const returnCoef = getPieReturn(pie)
        const pnl = getPiePnl(pie)

        return (
          <button
            key={pie.id}
            className={`watchlist-item ${selectedId === pie.id ? 'selected' : ''}`}
            onClick={() => onSelectPie(pie.id)}
            type="button"
          >
            <div className="watchlist-top">
              <div>
                <div className="watchlist-name">Pie #{pie.id}</div>
                <div className="watchlist-value numeric">{formatNumber(pie.result?.priceAvgValue)}</div>
              </div>
              <StatusPill status={pie.status} />
            </div>

            <div className="watchlist-bottom">
              <span className={`numeric tone-${numberTone(pnl)}`}>{formatSignedNumber(pnl)}</span>
              <span className={`numeric tone-${numberTone(returnCoef)}`}>{formatSignedPercent(returnCoef)}</span>
            </div>
          </button>
        )
      })}
    </div>
  )
}

function InstrumentIssuePills({ issues }) {
  if (!issues?.length) return null

  return (
    <div className="issue-pill-list">
      {issues.map((issue) => (
        <span
          key={`${issue.name}-${issue.severity}`}
          className={`issue-pill issue-${String(issue.severity || 'INFORMATIVE').toLowerCase()}`}
        >
          {String(issue.name || '').replaceAll('_', ' ')}
        </span>
      ))}
    </div>
  )
}

function SearchResults({ results, onAdd, existingTickers }) {
  const visibleResults = results.filter((result) => !existingTickers.has(result.ticker))

  if (!visibleResults.length) {
    return <div className="search-results-empty">No matching instruments.</div>
  }

  return (
    <div className="search-results">
      {visibleResults.map((instrument) => (
        <button
          key={instrument.ticker}
          className="search-result"
          onClick={() => onAdd(instrument)}
          type="button"
        >
          <div className="search-result-main">
            <strong>{instrument.ticker}</strong>
            <span>{instrument.name}</span>
          </div>
          <div className="search-result-meta">
            <span>{instrument.type}</span>
            <span>{instrument.currencyCode}</span>
          </div>
        </button>
      ))}
    </div>
  )
}

function SettingsDrawer({ draft, onChange, onClose }) {
  return (
    <div className="drawer-overlay" onClick={onClose} role="presentation">
      <aside className="drawer" onClick={(event) => event.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <div className="drawer-eyebrow">Settings</div>
            <h3>Pie configuration</h3>
          </div>
          <button type="button" className="ghost-button" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="drawer-grid">
          <label>
            <span>Name</span>
            <input value={draft.settings.name} onChange={(event) => onChange('name', event.target.value)} />
          </label>

          <label>
            <span>Dividend action</span>
            <select
              value={draft.settings.dividendCashAction}
              onChange={(event) => onChange('dividendCashAction', event.target.value)}
            >
              <option value="REINVEST">Reinvest</option>
              <option value="TO_ACCOUNT_CASH">To account cash</option>
            </select>
          </label>

          <label>
            <span>Goal</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={draft.settings.goal}
              onChange={(event) => onChange('goal', event.target.value)}
              placeholder="Optional"
            />
          </label>

          <label>
            <span>End date</span>
            <input
              type="date"
              value={draft.settings.endDate}
              onChange={(event) => onChange('endDate', event.target.value)}
            />
          </label>

          <label className="drawer-full">
            <span>Icon</span>
            <input
              value={draft.settings.icon}
              onChange={(event) => onChange('icon', event.target.value)}
              placeholder="Trading 212 icon id"
            />
          </label>
        </div>
      </aside>
    </div>
  )
}

function InstrumentDrawer({
  searchQuery,
  onSearchChange,
  searchState,
  searchResults,
  existingTickers,
  onAdd,
  onClose,
}) {
  return (
    <div className="drawer-overlay" onClick={onClose} role="presentation">
      <aside className="drawer" onClick={(event) => event.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <div className="drawer-eyebrow">Add instrument</div>
            <h3>Search Trading 212 instruments</h3>
          </div>
          <button type="button" className="ghost-button" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="stack-gap">
          <input
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search by ticker, name, or ISIN"
          />

          {searchState.loading && <div className="muted-text">Searching instruments...</div>}
          {searchState.error && <div className="banner banner-error">{searchState.error}</div>}
          {!searchState.loading && searchQuery.trim().length >= 2 && (
            <SearchResults
              results={searchResults}
              onAdd={onAdd}
              existingTickers={existingTickers}
            />
          )}
        </div>
      </aside>
    </div>
  )
}

function PieEditor({ pieId, pieSummary, onRefreshPies }) {
  const [draft, setDraft] = useState(null)
  const [liveDraft, setLiveDraft] = useState(null)
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState(null)
  const [draftNotice, setDraftNotice] = useState(null)
  const [saving, setSaving] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searchState, setSearchState] = useState({ loading: false, error: null })
  const [instrumentFilter, setInstrumentFilter] = useState('')
  const [targetInputDrafts, setTargetInputDrafts] = useState({})
  const [drawerMode, setDrawerMode] = useState(null)

  const deferredSearchQuery = useDeferredValue(searchQuery)
  const deferredInstrumentFilter = useDeferredValue(instrumentFilter)
  const isDirty = Boolean(draft && liveDraft && JSON.stringify(draft) !== JSON.stringify(liveDraft))

  useEffect(() => {
    let ignore = false

    async function loadPie() {
      setLoading(true)
      setStatus(null)
      setDraftNotice(null)
      setDraft(null)
      setLiveDraft(null)
      setSearchQuery('')
      setSearchResults([])
      setSearchState({ loading: false, error: null })
      setInstrumentFilter('')
      setTargetInputDrafts({})
      setDrawerMode(null)

      try {
        const pie = await fetchJson(`${API_BASE}/pies/${pieId}`)
        const tickers = (pie.instruments ?? []).map((instrument) => instrument.ticker).join(',')
        let metadataResults = []

        if (tickers) {
          try {
            metadataResults = await fetchJson(
              `${API_BASE}/instruments?tickers=${encodeURIComponent(tickers)}&limit=50`,
            )
          } catch {
            metadataResults = []
          }
        }

        const metadataByTicker = Object.fromEntries(
          metadataResults.map((instrument) => [instrument.ticker, instrument]),
        )
        const live = buildDraftFromPie(pie, metadataByTicker)
        const savedDraft = loadDraft(pieId)
        const initialDraft = savedDraft ? mergeSavedDraft(live, savedDraft) : live

        if (!ignore) {
          setLiveDraft(live)
          setDraft(initialDraft)
          setDraftNotice(
            savedDraft
              ? {
                  message: `Loaded local draft from ${new Date(savedDraft.savedAt).toLocaleString()}.`,
                }
              : null,
          )
        }
      } catch (error) {
        if (!ignore) {
          setStatus({ type: 'error', message: error.message })
        }
      } finally {
        if (!ignore) {
          setLoading(false)
        }
      }
    }

    loadPie()

    return () => {
      ignore = true
    }
  }, [pieId])

  useEffect(() => {
    if (!pieId || !draft || !liveDraft) return

    if (isDirty) {
      saveDraft(pieId, draft)
    } else {
      clearDraft(pieId)
    }
  }, [draft, isDirty, liveDraft, pieId])

  useEffect(() => {
    const query = deferredSearchQuery.trim()
    if (!query || query.length < 2) {
      setSearchResults([])
      setSearchState({ loading: false, error: null })
      return
    }

    let ignore = false
    setSearchState({ loading: true, error: null })

    fetchJson(`${API_BASE}/instruments?query=${encodeURIComponent(query)}&limit=12`)
      .then((results) => {
        if (!ignore) {
          setSearchResults(results)
          setSearchState({ loading: false, error: null })
        }
      })
      .catch((error) => {
        if (!ignore) {
          setSearchResults([])
          setSearchState({ loading: false, error: error.message })
        }
      })

    return () => {
      ignore = true
    }
  }, [deferredSearchQuery])

  function updateSettings(field, value) {
    setDraft((current) => ({
      ...current,
      settings: {
        ...current.settings,
        [field]: value,
      },
    }))
  }

  function updateInstrument(ticker, updater) {
    setDraft((current) => ({
      ...current,
      instruments: current.instruments.map((instrument) =>
        instrument.ticker === ticker ? updater(instrument) : instrument,
      ),
    }))
  }

  function equaliseUnlocked() {
    setTargetInputDrafts({})
    setDraft((current) => ({
      ...current,
      instruments: rebalanceUnlockedInstruments(current.instruments, 'equal'),
    }))
  }

  function fitToHundred() {
    setTargetInputDrafts({})
    setDraft((current) => ({
      ...current,
      instruments: rebalanceUnlockedInstruments(current.instruments, 'proportional'),
    }))
  }

  function addInstrument(instrument) {
    setTargetInputDrafts({})
    setDraft((current) => {
      if (current.instruments.some((entry) => entry.ticker === instrument.ticker)) {
        return current
      }

      const next = {
        ...current,
        instruments: [
          ...current.instruments,
          {
            ticker: instrument.ticker,
            name: instrument.name || instrument.shortName || instrument.ticker,
            shortName: instrument.shortName || '',
            type: instrument.type || '',
            currencyCode: instrument.currencyCode || '',
            currentShare: 0,
            ownedQuantity: 0,
            weightBps: 0,
            issues: [],
            locked: false,
            value: 0,
            investedValue: 0,
            pnl: 0,
            pnlPct: 0,
          },
        ],
      }

      return {
        ...next,
        instruments: rebalanceUnlockedInstruments(next.instruments, 'equal'),
      }
    })

    setSearchQuery('')
    setSearchResults([])
    setDrawerMode(null)
  }

  function removeInstrument(ticker) {
    setTargetInputDrafts((current) => {
      const next = { ...current }
      delete next[ticker]
      return next
    })
    setDraft((current) => {
      const next = {
        ...current,
        instruments: current.instruments.filter((instrument) => instrument.ticker !== ticker),
      }

      return {
        ...next,
        instruments: rebalanceUnlockedInstruments(next.instruments, 'proportional'),
      }
    })
  }

  function restoreLiveState() {
    setTargetInputDrafts({})
    setDraft(clone(liveDraft))
    setDraftNotice(null)
    setStatus(null)
  }

  function handleTargetInputChange(ticker, rawValue) {
    setTargetInputDrafts((current) => ({
      ...current,
      [ticker]: rawValue,
    }))

    if (rawValue === '') {
      return
    }

    const parsedValue = Number(rawValue)
    if (!Number.isFinite(parsedValue)) {
      return
    }

    updateInstrument(ticker, (currentInstrument) => ({
      ...currentInstrument,
      weightBps: percentToBps(parsedValue),
    }))
  }

  function commitTargetInput(ticker) {
    const rawValue = targetInputDrafts[ticker]
    if (rawValue == null) {
      return
    }

    const parsedValue = Number(rawValue)
    if (rawValue !== '' && Number.isFinite(parsedValue)) {
      updateInstrument(ticker, (currentInstrument) => ({
        ...currentInstrument,
        weightBps: percentToBps(parsedValue),
      }))
    }

    setTargetInputDrafts((current) => {
      const next = { ...current }
      delete next[ticker]
      return next
    })
  }

  function cancelTargetInput(ticker) {
    setTargetInputDrafts((current) => {
      const next = { ...current }
      delete next[ticker]
      return next
    })
  }

  async function saveChanges() {
    setSaving(true)
    setStatus(null)

    try {
      const payload = {
        name: draft.settings.name,
        dividendCashAction: draft.settings.dividendCashAction,
        goal: draft.settings.goal === '' ? null : Number(draft.settings.goal),
        endDate: draft.settings.endDate || null,
        icon: draft.settings.icon,
        instruments: draft.instruments.map((instrument) => ({
          ticker: instrument.ticker,
          weight: bpsToShare(instrument.weightBps),
        })),
      }

      const updatedPie = await fetchJson(`${API_BASE}/pies/${pieId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const updatedDraft = buildDraftFromPie(updatedPie, metadataMap(draft.instruments))
      setDraft(updatedDraft)
      setLiveDraft(clone(updatedDraft))
      setDraftNotice(null)
      clearDraft(pieId)
      setStatus({ type: 'success', message: 'Changes saved to Trading 212.' })
      onRefreshPies?.()
    } catch (error) {
      setStatus({ type: 'error', message: error.message })
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <div className="panel loading-panel">Loading pie...</div>
  }

  if (!draft) {
    return <div className="panel empty-state">Pick a pie to start editing.</div>
  }

  const totalWeightBps = draft.instruments.reduce((sum, instrument) => sum + instrument.weightBps, 0)
  const remainingBps = TOTAL_BPS - totalWeightBps
  const normalizedInstrumentFilter = deferredInstrumentFilter.trim().toLowerCase()
  const visibleInstruments = normalizedInstrumentFilter
    ? draft.instruments.filter((instrument) =>
        [instrument.ticker, instrument.name, instrument.shortName, instrument.type]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(normalizedInstrumentFilter)),
      )
    : draft.instruments
  const existingTickers = new Set(draft.instruments.map((instrument) => instrument.ticker))
  const hasIrreversibleIssues = draft.instruments.some((instrument) =>
    instrument.issues?.some((issue) => issue.severity === 'IRREVERSIBLE'),
  )
  const currentValue =
    Number(pieSummary?.result?.priceAvgValue) ||
    draft.instruments.reduce((sum, instrument) => sum + Number(instrument.value ?? 0), 0)
  const investedValue =
    Number(pieSummary?.result?.priceAvgInvestedValue) ||
    draft.instruments.reduce((sum, instrument) => sum + Number(instrument.investedValue ?? 0), 0)
  const profitLoss =
    Number(pieSummary?.result?.priceAvgResult) ||
    draft.instruments.reduce((sum, instrument) => sum + Number(instrument.pnl ?? 0), 0)
  const profitLossPct =
    pieSummary?.result?.priceAvgResultCoef != null
      ? Number(pieSummary.result.priceAvgResultCoef)
      : investedValue > 0
        ? profitLoss / investedValue
        : 0
  const canSave =
    draft.settings.name.trim() &&
    draft.instruments.length > 0 &&
    totalWeightBps === TOTAL_BPS &&
    draft.instruments.every((instrument) => instrument.weightBps > 0)

  return (
    <div className="terminal-shell">
      <div className="terminal-header panel">
        <div className="terminal-title">
          <div className="terminal-eyebrow">Execution workspace</div>
          <h2>{draft.settings.name || `Pie #${pieId}`}</h2>
          <div className="terminal-meta">
            <StatusPill status={pieSummary?.status} />
            <span className="terminal-meta-item">Progress {Math.round(Number(pieSummary?.progress ?? 0) * 100)}%</span>
            <span className="terminal-meta-item">Slices {draft.instruments.length}</span>
            <span className="terminal-meta-item">Remaining {formatSignedPercentFromBps(remainingBps)}</span>
          </div>
        </div>

        <div className="terminal-actions">
          <button type="button" className="ghost-button" onClick={() => setDrawerMode('add')}>
            Add instrument
          </button>
          <button type="button" className="ghost-button" onClick={() => setDrawerMode('settings')}>
            Settings
          </button>
          <button type="button" className="ghost-button" onClick={equaliseUnlocked}>
            Equalise
          </button>
          <button type="button" className="ghost-button" onClick={fitToHundred}>
            Fit 100%
          </button>
          <button type="button" className="ghost-button" onClick={restoreLiveState}>
            Reset
          </button>
          <button type="button" className="primary-button" onClick={saveChanges} disabled={!canSave || saving}>
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>

      {draftNotice && <div className="panel banner banner-info">{draftNotice.message}</div>}
      {hasIrreversibleIssues && (
        <div className="panel banner banner-warn">
          One or more holdings have Trading 212 irreversible issues. Review them before you save.
        </div>
      )}
      {status && (
        <div className={`panel banner ${status.type === 'success' ? 'banner-success' : 'banner-error'}`}>
          {status.message}
        </div>
      )}

      <div className="metric-strip">
        <MetricCard label="Current value" value={formatNumber(currentValue)} detail="Account currency" />
        <MetricCard
          label="Profit / loss"
          value={formatSignedNumber(profitLoss)}
          detail={investedValue > 0 ? `Cost basis ${formatNumber(investedValue)}` : 'No invested value'}
          tone={numberTone(profitLoss)}
        />
        <MetricCard
          label="Return"
          value={formatSignedPercent(profitLossPct)}
          detail={profitLossPct >= 0 ? 'Above cost basis' : 'Below cost basis'}
          tone={numberTone(profitLossPct)}
        />
        <MetricCard
          label="Dividend gain"
          value={formatNumber(pieSummary?.dividendDetails?.gained ?? 0)}
          detail={`Cash ${formatNumber(pieSummary?.dividendDetails?.inCash ?? 0)} / Reinvested ${formatNumber(
            pieSummary?.dividendDetails?.reinvested ?? 0,
          )}`}
        />
        <MetricCard
          label="Target balance"
          value={`${formatPercentFromBps(totalWeightBps)}%`}
          detail={`${draft.instruments.filter((instrument) => instrument.locked).length} locked`}
          tone={remainingBps === 0 ? 'positive' : 'negative'}
        />
      </div>

      <div className="insight-grid">
        <div className="panel">
          <AllocationOverview instruments={draft.instruments} />
        </div>
        <div className="panel">
          <DriftMonitor instruments={draft.instruments} />
        </div>
        <div className="panel">
          <PerformancePanel instruments={draft.instruments} />
        </div>
      </div>

      <div className="panel holdings-panel">
        <div className="holdings-toolbar">
          <div className="panel-title-row">
            <h3>Holdings</h3>
            <span className="panel-note">
              {visibleInstruments.length} of {draft.instruments.length} shown
            </span>
          </div>

          <div className="holdings-tools">
            <input
              value={instrumentFilter}
              onChange={(event) => setInstrumentFilter(event.target.value)}
              placeholder="Filter current pie by ticker or name"
            />
          </div>
        </div>

        <div className="holdings-table-wrap">
          <table className="holdings-table">
            <thead>
              <tr>
                <th>Instrument</th>
                <th>Value</th>
                <th>Live %</th>
                <th>Target %</th>
                <th>Drift</th>
                <th>P/L</th>
                <th>Return</th>
                <th>Qty</th>
                <th>Lock</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visibleInstruments.map((instrument) => {
                const currentBps = shareToBps(instrument.currentShare)
                const driftBps = instrument.weightBps - currentBps

                return (
                  <tr key={instrument.ticker}>
                    <td className="instrument-cell">
                      <div className="instrument-main">
                        <strong>{instrument.name}</strong>
                      </div>
                      <InstrumentIssuePills issues={instrument.issues} />
                    </td>
                    <td className="numeric">{formatNumber(instrument.value)}</td>
                    <td className="numeric">{(instrument.currentShare * 100).toFixed(2)}%</td>
                    <td>
                      <input
                        className="target-input numeric"
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={targetInputDrafts[instrument.ticker] ?? formatPercentFromBps(instrument.weightBps)}
                        onChange={(event) => handleTargetInputChange(instrument.ticker, event.target.value)}
                        onBlur={() => commitTargetInput(instrument.ticker)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.currentTarget.blur()
                          }

                          if (event.key === 'Escape') {
                            cancelTargetInput(instrument.ticker)
                            event.currentTarget.blur()
                          }
                        }}
                      />
                    </td>
                    <td className={`numeric tone-${numberTone(driftBps)}`}>{formatSignedPercentFromBps(driftBps)}</td>
                    <td className={`numeric tone-${numberTone(instrument.pnl)}`}>{formatSignedNumber(instrument.pnl)}</td>
                    <td className={`numeric tone-${numberTone(instrument.pnlPct)}`}>{formatSignedPercent(instrument.pnlPct)}</td>
                    <td className="numeric">{formatNumber(instrument.ownedQuantity, 4)}</td>
                    <td>
                      <label className="lock-toggle inline">
                        <input
                          type="checkbox"
                          checked={instrument.locked}
                          onChange={(event) =>
                            updateInstrument(instrument.ticker, (currentInstrument) => ({
                              ...currentInstrument,
                              locked: event.target.checked,
                            }))
                          }
                        />
                        <span>{instrument.locked ? 'On' : 'Off'}</span>
                      </label>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="danger-button small"
                        onClick={() => removeInstrument(instrument.ticker)}
                        disabled={draft.instruments.length === 1}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                )
              })}

              {!visibleInstruments.length && (
                <tr>
                  <td colSpan="10" className="table-empty">
                    No instruments match this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {drawerMode === 'settings' && (
        <SettingsDrawer draft={draft} onChange={updateSettings} onClose={() => setDrawerMode(null)} />
      )}

      {drawerMode === 'add' && (
        <InstrumentDrawer
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchState={searchState}
          searchResults={searchResults}
          existingTickers={existingTickers}
          onAdd={addInstrument}
          onClose={() => setDrawerMode(null)}
        />
      )}
    </div>
  )
}

function App() {
  const [pies, setPies] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  async function refreshPies() {
    try {
      const data = await fetchJson(`${API_BASE}/pies`)
      setPies(data)
    } catch {
      // Keep the existing watchlist state if a background refresh fails.
    }
  }

  useEffect(() => {
    let ignore = false

    fetchJson(`${API_BASE}/pies`)
      .then((data) => {
        if (!ignore) {
          setPies(data)
          setSelectedId((current) => current ?? data[0]?.id ?? null)
        }
      })
      .catch((loadError) => {
        if (!ignore) {
          setError(loadError.message)
        }
      })
      .finally(() => {
        if (!ignore) {
          setLoading(false)
        }
      })

    return () => {
      ignore = true
    }
  }, [])

  const selectedPieSummary = pies.find((pie) => pie.id === selectedId) ?? null

  return (
    <div className="app-shell">
      <aside className="sidebar panel">
        <div className="sidebar-header">
          <div className="terminal-eyebrow">Pie desk</div>
          <h1>T212 Pie Manager</h1>
          <p>Build the target mix here. Execute the rebalance in Trading 212 when the allocation is ready.</p>
        </div>

        <div className="sidebar-section-title">Pies</div>
        {loading && <div className="loading-panel">Loading pies...</div>}
        {error && !loading && <div className="banner banner-error">{error}</div>}
        {!loading && !error && <PieList pies={pies} selectedId={selectedId} onSelectPie={setSelectedId} />}
      </aside>

      <main className="main-panel">
        {selectedId ? (
          <PieEditor
            key={selectedId}
            pieId={selectedId}
            pieSummary={selectedPieSummary}
            onRefreshPies={refreshPies}
          />
        ) : (
          <div className="panel empty-state">No pie selected.</div>
        )}
      </main>
    </div>
  )
}

export default App
