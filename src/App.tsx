import { useMemo, useState, useEffect } from 'react'
import './App.css'

type Song = {
  id: number
  label: string
  seconds: number
}

type Variant = {
  sides: Song[][]
  sums: number[]
  totalDeviation: number
  maxDeviation: number
}

function parseTimeToSeconds(t: string): number | null {
  // Accept formats: mm:ss, m:ss, or minutes as decimal/integer (e.g. 3.5 => 3.5 minutes)
  const s = t.trim()
  if (!s) return null
  if (s.includes(':')) {
    const parts = s.split(':').map(p => p.trim())
    if (parts.length === 2) {
      const m = parseInt(parts[0], 10)
      const sec = parseInt(parts[1], 10)
      if (Number.isFinite(m) && Number.isFinite(sec)) return m * 60 + sec
    }
    return null
  }
  // If decimal or integer, treat as minutes (possibly decimal)
  const asNum = Number(s)
  if (!Number.isFinite(asNum)) return null
  return Math.round(asNum * 60)
}

function secondsToLabel(sec: number) {
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

function computeDeviation(sums: number[], targets: number[]) {
  let total = 0
  let maxd = 0
  for (let i = 0; i < targets.length; i++) {
    const d = Math.abs((sums[i] || 0) - targets[i])
    total += d
    if (d > maxd) maxd = d
  }
  return { totalDeviation: total, maxDeviation: maxd }
}

export default function App() {
  // Song rows: each row has a name and a time string (mm:ss or decimal minutes)
  const [songRows, setSongRows] = useState<{ name: string; time: string }[]>([
    { name: 'Song 1', time: '3:30' },
    { name: 'Song 2', time: '4:12' },
  ])
  const [lengthInput, setLengthInput] = useState('')
  const [variants, setVariants] = useState<Variant[]>([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [status, setStatus] = useState<string | null>(null)
  const [orderMatters, setOrderMatters] = useState(false)

  // History stored in localStorage: compact snapshot of past generated runs
  type HistoryEntry = {
    id: string
    timestamp: number
    songs: { name: string; time: string }[]
    lengthInput: string
    orderMatters: boolean
    targets: number[]
    variantCount: number
    topVariants: Array<{
      sides: { label: string; seconds: number }[][]
      sums: number[]
      totalDeviation: number
      maxDeviation: number
    }>
  }

  const HISTORY_KEY = 'decktime_history_v1'
  const [history, setHistory] = useState<HistoryEntry[]>([])

  useEffect(() => {
    const raw = localStorage.getItem(HISTORY_KEY)
    if (!raw) return
    try {
      const parsed = JSON.parse(raw) as HistoryEntry[]
      setHistory(parsed)
    } catch (e) {
      console.warn('Failed to parse decktime history from localStorage', e)
    }
  }, [])

  const persistHistory = (h: HistoryEntry[]) => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(h))
    } catch (e) {
      console.warn('Failed to persist history', e)
    }
  }

  const saveHistory = (entry: Omit<HistoryEntry, 'id' | 'timestamp'>) => {
    const newEntry: HistoryEntry = {
      id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8),
      timestamp: Date.now(),
      ...entry,
    }
    setHistory(prev => {
      const next = [newEntry, ...prev].slice(0, 50) // keep last 50
      persistHistory(next)
      return next
    })
  }

  const deleteHistoryEntry = (id: string) => {
    setHistory(prev => {
      const next = prev.filter(e => e.id !== id)
      persistHistory(next)
      return next
    })
  }

  const restoreHistoryEntry = (e: HistoryEntry) => {
    setSongRows(e.songs)
    setLengthInput(e.lengthInput)
    setOrderMatters(e.orderMatters)
    // Rebuild variants from the compact topVariants snapshot
    const rebuilt: Variant[] = e.topVariants.map(tv => ({
      sides: tv.sides.map(side => side.map((s, idx) => ({ id: idx, label: s.label, seconds: s.seconds }))),
      sums: tv.sums.slice(),
      totalDeviation: tv.totalDeviation,
      maxDeviation: tv.maxDeviation,
    }))
    setVariants(rebuilt)
    setCurrentIndex(0)
    setStatus(`Restored ${e.variantCount} variants from history`)
    window.setTimeout(() => setStatus(null), 2500)
  }

  const addSong = (afterIndex?: number) => {
    setSongRows(prev => {
      const copy = prev.slice()
      const newRow = { name: `Song ${copy.length + 1}`, time: '' }
      if (afterIndex === undefined) copy.push(newRow)
      else copy.splice(afterIndex + 1, 0, newRow)
      return copy
    })
  }

  const removeSong = (index: number) => {
    setSongRows(prev => prev.filter((_, i) => i !== index))
  }

  const updateSongRow = (index: number, fields: Partial<{ name: string; time: string }>) => {
    setSongRows(prev => prev.map((r, i) => (i === index ? { ...r, ...fields } : r)))
  }

  const fillSampleSongs = () => {
    setSongRows([
      { name: 'Intro', time: '1:20' },
      { name: 'First Track', time: '3:45' },
      { name: 'Second Track', time: '4:10' },
      { name: 'Interlude', time: '2:30' },
      { name: 'Finale', time: '5:00' },
    ])
  }

  // Import songs from CSV-like text. Each line: name,time  e.g. "Song A,3:30"
  const importFromCSV = (text: string) => {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
    const parsed: { name: string; time: string }[] = []
    for (const line of lines) {
      // Support CSV or tab-separated, and allow a single value treated as time with generated name
      const parts = line.split(/[,\t]/).map(p => p.trim()).filter(Boolean)
      if (parts.length === 0) continue
      if (parts.length === 1) {
        // Only time provided -> auto name
        parsed.push({ name: `Song ${songRows.length + parsed.length + 1}`, time: parts[0] })
      } else {
        parsed.push({ name: parts[0], time: parts[1] })
      }
    }
    if (parsed.length === 0) return
    setSongRows(prev => prev.concat(parsed))
  }

  const parseInputs = () => {
    // Build songs from songRows (name + time)
    const songs: Song[] = []
    songRows.forEach((r, i) => {
      const timeStr = (r.time || '').trim()
      if (!timeStr) return
      const sec = parseTimeToSeconds(timeStr)
      if (sec !== null) songs.push({ id: i, label: `${r.name} (${timeStr})`, seconds: sec })
    })

    const rawTargets = lengthInput.split(',').map(s => s.trim()).filter(Boolean)
    let targets: number[] = []
    if (rawTargets.length === 0) {
      // default - two sides of 22 minutes (1320s)
      targets = [22 * 60, 22 * 60]
    } else if (rawTargets.length === 1) {
      const v = parseTimeToSeconds(rawTargets[0])
      if (v !== null) targets = [v, v]
    } else {
      const parsed = rawTargets.map(r => parseTimeToSeconds(r)).filter((x): x is number => x !== null)
      if (parsed.length === rawTargets.length) targets = parsed
    }

    return { songs, targets }
  }

  // Validation & derived info for UI
  const { invalidRows, parsedCount, totalSeconds } = (() => {
    const invalid = new Set<number>()
    let parsed = 0
    let total = 0
    songRows.forEach((r, i) => {
      const t = (r.time || '').trim()
      if (!t) return
      const sec = parseTimeToSeconds(t)
      if (sec === null) invalid.add(i)
      else {
        parsed++
        total += sec
      }
    })
    return { invalidRows: invalid, parsedCount: parsed, totalSeconds: total }
  })()

  const generateVariants = () => {
    setStatus(null)
    const { songs, targets } = parseInputs()
    if (songs.length === 0) {
      setStatus('No valid songs parsed. Enter comma-separated times like "3:30,4:12,2:45" or minutes like "3.5"')
      return
    }
    if (targets.length === 0) {
      setStatus('No valid side lengths parsed. Enter comma-separated side lengths (mm:ss or minutes)')
      return
    }

    const K = targets.length
    const S = songs.length
    // limit search space to avoid explosion
    const MAX_ASSIGNMENTS = 200000
    let assignmentCount = 0
    const results: Variant[] = []

    // start with empty arrays
    const sides: Song[][] = Array.from({ length: K }, () => [])
    const sums: number[] = Array.from({ length: K }, () => 0)
    const seen = new Set<string>()

    // helper to produce a canonical key for current sides that ignores order within a side
    // and ignores permutations between sides that have identical target lengths
    const canonicalKeyForSides = () => {
      // string form of targets, preserve order of first occurrence
      const targetStrings = targets.map(t => String(t))
      const uniqueTargets: string[] = []
      for (const ts of targetStrings) if (!uniqueTargets.includes(ts)) uniqueTargets.push(ts)

      const groupParts: string[] = []
      for (const ut of uniqueTargets) {
        // collect sides that have this target
        const sideStrings: string[] = []
        for (let si = 0; si < K; si++) {
          if (String(targets[si]) !== ut) continue
          const ids = sides[si].map(s => s.id).slice().sort((a, b) => a - b)
          sideStrings.push(ids.join(','))
        }
        // sides with same target can be permuted, so sort their string representations
        sideStrings.sort()
        groupParts.push(`${ut}:[${sideStrings.join('|')}]`)
      }
      return groupParts.join('||')
    }

    function dfs(i: number) {
      if (assignmentCount > MAX_ASSIGNMENTS) return
      if (i === S) {
        assignmentCount++
        // produce canonical key and dedupe equivalent groupings unless order matters
        if (!orderMatters) {
          const key = canonicalKeyForSides()
          if (seen.has(key)) return
          seen.add(key)
        }

        const { totalDeviation, maxDeviation } = computeDeviation(sums, targets)
        // deep copy sides
        const copySides = sides.map(arr => arr.slice())
        results.push({ sides: copySides, sums: sums.slice(), totalDeviation, maxDeviation })
        return
      }

      const song = songs[i]
      for (let k = 0; k < K; k++) {
        // Enforce: the sum for a side may never exceed that side's target length.
        // If placing this song would push the side over its target, skip this side.
        if (sums[k] + song.seconds > targets[k]) continue

        sides[k].push(song)
        sums[k] += song.seconds
        dfs(i + 1)
        sums[k] -= song.seconds
        sides[k].pop()
        if (assignmentCount > MAX_ASSIGNMENTS) break
      }
    }

    dfs(0)

    if (assignmentCount === 0) {
      setStatus('No valid variants generated — the "never exceed side length" constraint prevented any complete assignments. Try increasing side lengths or removing/shortening songs.')
      return
    }

    // rank by totalDeviation, then maxDeviation
    results.sort((a, b) => {
      if (a.totalDeviation !== b.totalDeviation) return a.totalDeviation - b.totalDeviation
      return a.maxDeviation - b.maxDeviation
    })

    if (results.length > 10000) {
      setStatus(`Generated ${results.length} variants — keeping top 2000 for UI.`)
      setVariants(results.slice(0, 2000))
    } else {
      setStatus(`Generated ${results.length} variants.`)
      setVariants(results)
    }
    setCurrentIndex(0)

    // Save a compact snapshot to history (top 10 variants) for later restore
    try {
      const top = results.slice(0, 10).map(v => ({
        sides: v.sides.map(side => side.map(s => ({ label: s.label, seconds: s.seconds }))),
        sums: v.sums.slice(),
        totalDeviation: v.totalDeviation,
        maxDeviation: v.maxDeviation,
      }))
      saveHistory({
        songs: songRows,
        lengthInput,
        orderMatters,
        targets,
        variantCount: results.length,
        topVariants: top,
      })
    } catch (e) {
      console.warn('Failed to save history', e)
    }

  }

  const current = variants[currentIndex]

  const next = () => setCurrentIndex(i => Math.min(variants.length - 1, i + 1))
  const prev = () => setCurrentIndex(i => Math.max(0, i - 1))

  const updateCurrentVariant = (newVariant: Variant) => {
    setVariants(prev => {
      const copy = prev.slice()
      copy[currentIndex] = newVariant
      return copy
    })
  }

  const moveWithinSide = (sideIdx: number, from: number, to: number) => {
    if (!current) return
    const newSides = current.sides.map(arr => arr.slice())
    const arr = newSides[sideIdx]
    if (from < 0 || to < 0 || from >= arr.length || to >= arr.length) return
    const [item] = arr.splice(from, 1)
    arr.splice(to, 0, item)
    const newSums = newSides.map(s => s.reduce((a, b) => a + b.seconds, 0))
    const { totalDeviation, maxDeviation } = computeDeviation(newSums, parseInputs().targets)
    updateCurrentVariant({ sides: newSides, sums: newSums, totalDeviation, maxDeviation })
  }

  const moveBetweenSides = (sideIdx: number, songIdx: number, direction: -1 | 1) => {
    if (!current) return
    const toIdx = sideIdx + direction
    if (toIdx < 0 || toIdx >= current.sides.length) return

    // Check target constraint before performing the move
    const targets = parseInputs().targets
    const song = current.sides[sideIdx][songIdx]
    const targetSumAfter = (current.sums[toIdx] || 0) + song.seconds
    if (targetSumAfter > (targets[toIdx] ?? Infinity)) {
      setStatus('Move blocked: would exceed target length for the destination side.')
      // clear status after a short timeout
      window.setTimeout(() => setStatus(null), 2500)
      return
    }

    const newSides = current.sides.map(arr => arr.slice())
    const fromArr = newSides[sideIdx]
    const [item] = fromArr.splice(songIdx, 1)
    newSides[toIdx].push(item)
    const newSums = newSides.map(s => s.reduce((a, b) => a + b.seconds, 0))
    const { totalDeviation, maxDeviation } = computeDeviation(newSums, targets)
    updateCurrentVariant({ sides: newSides, sums: newSums, totalDeviation, maxDeviation })
  }

  // Prettier computed derived values for display
  const bestSummary = useMemo(() => {
    if (!variants || variants.length === 0) return null
    const v = variants[0]
    return {
      totalDeviation: v.totalDeviation,
      maxDeviation: v.maxDeviation
    }
  }, [variants])

  return (
    <div style={{ padding: 20, fontFamily: 'sans-serif' }}>
      <h2>DeckTime — song-to-side variant generator</h2>

      <div style={{ marginBottom: 12 }}>
        <label style={{ fontWeight: 600 }}>Songs (name + time)</label>
        <div style={{ marginTop: 6, color: '#444' }}>{parsedCount} songs parsed, total {secondsToLabel(totalSeconds)}</div>
        <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {songRows.map((r, i) => (
            <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input value={r.name} onChange={e => updateSongRow(i, { name: e.target.value })} style={{ width: '40%' }} placeholder={`Song ${i + 1}`} />
              <input
                value={r.time}
                onChange={e => updateSongRow(i, { time: e.target.value })}
                style={{ width: '25%', borderColor: invalidRows.has(i) ? 'red' : undefined }}
                placeholder='3:30 or 3.5'
              />
              {invalidRows.has(i) && <span style={{ color: 'red', fontSize: 12 }}>Invalid time</span>}
              <button onClick={() => addSong(i)}>+ Add</button>
              <button onClick={() => removeSong(i)} disabled={songRows.length === 1}>Remove</button>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 8 }}>
          <button onClick={() => addSong()}>Add song</button>
          <button onClick={fillSampleSongs} style={{ marginLeft: 8 }}>Fill sample</button>
          <div style={{ marginTop: 8 }}>
            <label style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Paste CSV (one per line: "Name,Time")</label>
            <textarea id="csvPaste" placeholder='Song A,3:30\nSong B,4:12' style={{ width: '60%', height: 80 }} />
            <div>
              <button onClick={() => {
                const ta = document.getElementById('csvPaste') as HTMLTextAreaElement | null
                if (!ta) return
                importFromCSV(ta.value)
                ta.value = ''
              }} style={{ marginTop: 6 }}>Import CSV</button>
            </div>
          </div>
        </div>
        <div style={{ marginTop: 6, color: '#666' }}>Enter a time in mm:ss or decimal minutes (e.g. 3:30 or 3.5)</div>
      </div>

      <div style={{ marginBottom: 12 }}>
        <label>Enter side target lengths (comma separated). One value will be duplicated for 2 sides.</label>
        <br />
        <input style={{ width: '70%' }} value={lengthInput} onChange={e => setLengthInput(e.target.value)} placeholder='22:00 or 22' />
        <div style={{ marginTop: 8 }}>
          <label style={{ marginRight: 8 }}>
            <input type='checkbox' checked={orderMatters} onChange={e => setOrderMatters(e.target.checked)} /> Treat order within sides as significant
          </label>
          <div style={{ color: '#666', marginTop: 6 }}>
            When unchecked (default) the generator treats any order within a side as identical and will deduplicate equivalent groupings; when checked it will include different orders as separate variants.
          </div>
        </div>
      </div>

      <div style={{ marginBottom: 12 }}>
        <button onClick={generateVariants} disabled={invalidRows.size > 0 || parsedCount === 0}>Generate Variants</button>
        {invalidRows.size > 0 && <span style={{ marginLeft: 8, color: 'red' }}>Fix invalid times before generating</span>}
      </div>

      {status && <div style={{ marginBottom: 12 }}>{status}</div>}

      {variants.length > 0 && (
        <div>
          <div style={{ marginBottom: 8 }}>
            <button onClick={prev} disabled={currentIndex === 0}>Prev</button>
            <button onClick={next} disabled={currentIndex >= variants.length - 1}>Next</button>
            <span style={{ marginLeft: 12 }}>Variant {currentIndex + 1} of {variants.length}</span>
            {bestSummary && (
              <span style={{ marginLeft: 12, color: 'green' }}>Best total deviation: {Math.round(bestSummary.totalDeviation)}s</span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            {current.sides.map((side, idx) => {
              const target = parseInputs().targets[idx]
              const sum = current.sums[idx]
              const deviation = Math.abs(sum - target)
              return (
                <div key={idx} style={{ border: '1px solid #ccc', padding: 8, width: 260 }}>
                  <div style={{ fontWeight: 'bold' }}>Side {idx + 1}</div>
                  <div>Target: {secondsToLabel(target)}</div>
                  <div>Sum: {secondsToLabel(sum)} ({Math.round(sum / 60 * 100) / 100} min)</div>
                  <div>Deviation: {secondsToLabel(deviation)} ({Math.round(deviation)}s)</div>

                  <ul style={{ paddingLeft: 8 }}>
                    {side.map((song, sIdx) => (
                      <li key={song.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                        <div style={{ flex: 1 }}>{song.label} — {secondsToLabel(song.seconds)}</div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button onClick={() => moveWithinSide(idx, sIdx, sIdx - 1)} disabled={sIdx === 0}>▲</button>
                          <button onClick={() => moveWithinSide(idx, sIdx, sIdx + 1)} disabled={sIdx === side.length - 1}>▼</button>
                          {/* disable left/right when destination side would exceed its target */}
                          {(() => {
                            const targets = parseInputs().targets
                            const canLeft = idx > 0 && ((current.sums[idx - 1] || 0) + song.seconds <= (targets[idx - 1] ?? Infinity))
                            const canRight = idx < current.sides.length - 1 && ((current.sums[idx + 1] || 0) + song.seconds <= (targets[idx + 1] ?? Infinity))
                            return (
                              <>
                                <button onClick={() => moveBetweenSides(idx, sIdx, -1)} disabled={!canLeft}>←</button>
                                <button onClick={() => moveBetweenSides(idx, sIdx, 1)} disabled={!canRight}>→</button>
                              </>
                            )
                          })()}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* History panel */}
      <div style={{ marginTop: 20, marginBottom: 12 }}>
        <h3>Saved history</h3>
        {history.length === 0 ? (
          <div style={{ color: '#666' }}>No saved runs yet — generate variants to save a snapshot.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {history.map(h => (
              <div key={h.id} style={{ border: '1px solid #ddd', padding: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{new Date(h.timestamp).toLocaleString()}</div>
                  <div style={{ fontSize: 12, color: '#444' }}>{h.variantCount} variants — targets: {h.targets.map(t => secondsToLabel(t)).join(', ')}</div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => restoreHistoryEntry(h)}>Restore</button>
                  <button onClick={() => deleteHistoryEntry(h.id)}>Delete</button>
                </div>
              </div>
            ))}
            <div>
              <button onClick={() => { persistHistory([]); setHistory([]) }} style={{ color: 'red' }}>Clear history</button>
            </div>
          </div>
        )}
      </div>

      <div style={{ marginTop: 24, color: '#666' }}>
        Tips: for many songs the search space grows exponentially. If you have &gt;12 songs, try grouping or using approximate methods.
      </div>
    </div>
  )
}
