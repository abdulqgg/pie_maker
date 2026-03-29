import { useState, useEffect } from 'react'

function PieList({ pies, onSelectPie, selectedId }) {
  if (!pies.length) return <p>No pies found.</p>

  return (
    <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '2rem' }}>
      {pies.map(pie => (
        <div
          key={pie.id}
          onClick={() => onSelectPie(pie.id)}
          style={{
            padding: '1rem 1.5rem',
            background: selectedId === pie.id ? '#eef2ff' : 'white',
            border: selectedId === pie.id ? '2px solid #4f46e5' : '2px solid transparent',
            borderRadius: '8px',
            cursor: 'pointer',
            boxShadow: '0 1px 4px rgba(0,0,0,0.1)'
          }}
        >
          {`£${pie.result.priceAvgValue.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        </div>
      ))}
    </div>
  )
}

function PieEditor({ pieId }) {
  const [pie, setPie] = useState(null)
  const [weights, setWeights] = useState({})  // ticker -> weight percentage
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState(null)  // success/error message

  // Fetch the pie whenever pieId changes
  useEffect(() => {
    if (!pieId) return
    setPie(null)  // clear old pie while loading

    fetch(`http://localhost:8000/pies/${pieId}`)
      .then(res => res.json())
      .then(data => {
        setPie(data)
        // Build a weights object from the instruments
        // Convert 0.45 -> 45 for display
        const initialWeights = {}
        data.instruments.forEach(inst => {
          initialWeights[inst.ticker] = +(inst.expectedShare * 100).toFixed(2)
        })
        setWeights(initialWeights)
      })
  }, [pieId])  // re-runs every time pieId changes

  // Update a single ticker's weight
  function handleWeightChange(ticker, value) {
    setWeights(prev => ({
      ...prev,           // keep all existing weights
      [ticker]: value    // update just this one
    }))
  }

  // Calculate total so we can warn if it doesn't add up to 100
  const total = Object.values(weights).reduce((sum, w) => sum + (parseFloat(w) || 0), 0)
  const totalRounded = Math.round(total * 100) / 100
  const isValid = totalRounded === 100

  // Equalise all weights evenly
  function equalise() {
    const count = pie.instruments.length
    const equal = +(100 / count).toFixed(2)
    const newWeights = {}
    pie.instruments.forEach(inst => {
      newWeights[inst.ticker] = equal
    })
    setWeights(newWeights)
  }

  async function savePie() {
    setSaving(true)
    setStatus(null)

    const instruments = pie.instruments.map(inst => ({
      ticker: inst.ticker,
      weight: weights[inst.ticker] / 100  // convert 45 back to 0.45
    }))

    try {
      const res = await fetch(`http://localhost:8000/pies/${pieId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: pie.settings.name,
          dividendCashAction: pie.settings.dividendCashAction,
          instruments
        })
      })

      if (res.ok) {
        setStatus({ type: 'success', message: '✅ Pie saved successfully!' })
      } else {
        const err = await res.json()
        setStatus({ type: 'error', message: `❌ ${err.detail}` })
      }
    } catch (e) {
      setStatus({ type: 'error', message: '❌ Something went wrong' })
    }

    setSaving(false)
  }

  if (!pie) return <p>Loading pie...</p>

  return (
    <div style={{ background: 'white', borderRadius: '8px', padding: '1.5rem', boxShadow: '0 1px 4px rgba(0,0,0,0.1)' }}>
      <h2 style={{ marginBottom: '1rem' }}>{pie.settings.name}</h2>

      <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '1rem' }}>
        <thead>
          <tr>
            <th style={{ textAlign: 'left', padding: '0.5rem', borderBottom: '2px solid #e5e7eb', color: '#666' }}>Ticker</th>
            <th style={{ textAlign: 'left', padding: '0.5rem', borderBottom: '2px solid #e5e7eb', color: '#666' }}>Current %</th>
            <th style={{ textAlign: 'left', padding: '0.5rem', borderBottom: '2px solid #e5e7eb', color: '#666' }}>Target %</th>
          </tr>
        </thead>
        <tbody>
          {pie.instruments.map(inst => (
            <tr key={inst.ticker}>
              <td style={{ padding: '0.5rem', borderBottom: '1px solid #f3f4f6' }}>{inst.ticker}</td>
              <td style={{ padding: '0.5rem', borderBottom: '1px solid #f3f4f6', color: '#666' }}>
                {(inst.currentShare * 100).toFixed(2)}%
              </td>
              <td style={{ padding: '0.5rem', borderBottom: '1px solid #f3f4f6' }}>
                <input
                  type="number"
                  value={weights[inst.ticker] ?? ''}
                  min="0"
                  max="100"
                  step="0.01"
                  onChange={e => handleWeightChange(inst.ticker, parseFloat(e.target.value))}
                  style={{ width: '80px', padding: '0.3rem', border: '1px solid #d1d5db', borderRadius: '4px' }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Total weight indicator */}
      <p style={{ marginBottom: '1rem', color: isValid ? '#16a34a' : '#dc2626' }}>
        Total: <strong>{totalRounded}%</strong> {isValid ? '✅' : '⚠️ must equal 100%'}
      </p>

      <button
        onClick={equalise}
        style={{ padding: '0.6rem 1.2rem', marginRight: '0.5rem', background: '#e5e7eb', border: 'none', borderRadius: '6px', cursor: 'pointer' }}
      >
        ⚖️ Equalise
      </button>

      <button
        onClick={savePie}
        disabled={!isValid || saving}
        style={{ padding: '0.6rem 1.2rem', background: isValid ? '#4f46e5' : '#a5b4fc', color: 'white', border: 'none', borderRadius: '6px', cursor: isValid ? 'pointer' : 'not-allowed' }}
      >
        {saving ? 'Saving...' : '💾 Save changes'}
      </button>

      {status && (
        <p style={{ marginTop: '1rem', color: status.type === 'success' ? '#16a34a' : '#dc2626' }}>
          {status.message}
        </p>
      )}
    </div>
  )
}

function App() {
  const [pies, setPies] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState(null)

  useEffect(() => {
    fetch('http://localhost:8000/pies')
      .then(res => res.json())
      .then(data => {
        setPies(data)
        setLoading(false)
      })
  }, [])

  if (loading) return <p>Loading pies...</p>

  return (
    <div style={{ padding: '2rem', fontFamily: 'sans-serif', maxWidth: '800px', margin: '0 auto' }}>
      <h1 style={{ marginBottom: '1.5rem' }}>🥧 T212 Pie Editor</h1>
      <PieList pies={pies} selectedId={selectedId} onSelectPie={setSelectedId} />
      {selectedId && <PieEditor pieId={selectedId} />}
    </div>
  )
}

export default App