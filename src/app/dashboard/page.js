'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useDemoMode } from '@/contexts/DemoModeContext'

const S = {
  page:  { padding:'32px 36px', maxWidth:1300 },
  h1:    { fontSize:22, fontWeight:700, color:'#fff', letterSpacing:'-0.02em' },
  sub:   { fontSize:13, color:'#4A4F6A', marginTop:4 },
  card:  { background:'#0d0d18', border:'1px solid rgba(255,255,255,0.05)', borderRadius:14, padding:'20px 22px' },
  label: { fontSize:11, fontWeight:600, color:'#2a2d4a', textTransform:'uppercase', letterSpacing:'0.08em' },
}
const sc = s => s>=8?'#22d3a5':s>=6?'#00F6FF':'#4A4F6A'

export default function Dashboard() {
  const { demoMode } = useDemoMode()
  const b = demoMode ? { filter:'blur(6px)', userSelect:'none', pointerEvents:'none', transition:'filter 0.2s' } : {}

  const [stats, setStats]       = useState({ total:0, new:0, contacted:0, interested:0, clients:0, today:0, needsContact:0 })
  const [leads, setLeads]       = useState([])
  const [sequences, setSequences] = useState([])
  const [recentSends, setRecentSends] = useState([])
  const [loading, setLoading]   = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshMsg, setRefreshMsg] = useState(null)
  const [dismissed, setDismissed] = useState(new Set())

  // Cleanup state
  const [cleanupPreview, setCleanupPreview]       = useState(null)
  const [cleanupLoading, setCleanupLoading]       = useState(false)
  const [cleanupDone, setCleanupDone]             = useState(null)
  const [cleanupConfirming, setCleanupConfirming] = useState(false)

  async function loadAll() {
    const today = new Date().toISOString().split('T')[0]
    const [dashRes, seqRes, actRes] = await Promise.all([
      fetch('/api/dashboard').then(r => r.json()),
      fetch('/api/sequences').then(r => r.json()),
      fetch('/api/activity').then(r => r.json()),
    ])
    if (dashRes.leads) {
      const allLeads = dashRes.leads
      const todayLeads = allLeads.filter(l => l.created_at?.startsWith(today))
      setStats({
        total:        allLeads.length,
        new:          allLeads.filter(l => l.status === 'new').length,
        contacted:    allLeads.filter(l => l.status === 'contacted').length,
        interested:   allLeads.filter(l => l.status === 'interested').length,
        clients:      allLeads.filter(l => l.status === 'client').length,
        today:        todayLeads.length,
        needsContact: allLeads.filter(l => l.status === 'new' && l.email).length,
      })
      setLeads(allLeads.slice(0, 7))
    }
    if (seqRes.success) setSequences(seqRes.sequences || [])
    if (actRes.success) setRecentSends(actRes.recentSends || [])
  }

  useEffect(() => {
    loadAll().then(() => setLoading(false))
  }, [])

  async function checkReplies() {
    setRefreshing(true)
    setRefreshMsg(null)
    try {
      const res = await fetch('/api/check-replies')
      const data = await res.json()
      const closed = data.autoClosedSequences || 0
      const msgs   = (data.messages || []).length
      setRefreshMsg(
        closed > 0
          ? `${closed} new repl${closed === 1 ? 'y' : 'ies'} found — statuses updated`
          : msgs > 0
            ? `Checked ${msgs} message${msgs === 1 ? '' : 's'} — no new replies`
            : 'Inbox checked — nothing new'
      )
      await loadAll()
    } catch {
      setRefreshMsg('Could not reach inbox — check connection')
    }
    setRefreshing(false)
  }

  // Derive outreach state from sequences
  const now = new Date()
  const todayStart = new Date(); todayStart.setHours(0,0,0,0)

  // sequences API returns leads embedded as s.leads
  const enrichedSeqs = sequences.map(s => ({ ...s, lead: s.leads || null }))
  const dueToday    = enrichedSeqs.filter(s => !s.complete && !s.replied && new Date(s.next_due_at) <= now)
  const repliedSeqs = enrichedSeqs.filter(s => s.replied)
  const openedSeqs  = enrichedSeqs.filter(s => s.opened_at && !s.replied && !s.complete)
  const sentToday   = recentSends.filter(s => new Date(s.created_at) >= todayStart)

  async function loadCleanupPreview() {
    setCleanupLoading(true)
    const res = await fetch('/api/admin/cleanup-outreach')
    const data = await res.json()
    setCleanupPreview(data)
    setCleanupLoading(false)
  }

  async function runCleanup() {
    if (!cleanupPreview) return
    setCleanupConfirming(true)
    const res = await fetch('/api/admin/cleanup-outreach', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: true, before: cleanupPreview.suggestedCutoff }),
    })
    const data = await res.json()
    setCleanupDone(data)
    setCleanupConfirming(false)
    setCleanupPreview(null)
  }

  const ActionCard = ({ seq, type }) => {
    const lead = seq.lead
    if (!lead) return null
    if (dismissed.has(seq.id)) return null
    const isReply = type === 'reply'
    const accent = isReply ? '34,211,165' : '248,113,113'
    const pill   = isReply ? '💬 Replied' : '📬 F/U Due'
    const leadId = lead.id || seq.lead_id
    return (
      <div style={{
        display:'flex',alignItems:'center',gap:8,marginBottom:6,
      }}>
        <Link href={`/smart-outreach?lead=${leadId}`} style={{
          flex:1,display:'flex',justifyContent:'space-between',alignItems:'center',
          padding:'12px 16px',borderRadius:10,textDecoration:'none',
          background:`rgba(${accent},0.04)`,border:`1px solid rgba(${accent},0.12)`,
          transition:'all 0.15s',
        }}>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:13,fontWeight:700,color:'#e8ecf0',marginBottom:2,...b}}>{lead.full_name || lead.company}</div>
            <div style={{fontSize:11,color:'#4A4F6A',...b}}>{lead.company}</div>
          </div>
          <div style={{display:'flex',alignItems:'center',gap:8,flexShrink:0,marginLeft:12}}>
            <span style={{fontSize:10,fontWeight:700,padding:'2px 8px',borderRadius:99,
              background:`rgba(${accent},0.1)`,color:`rgb(${accent})`}}>{pill}</span>
            <span style={{fontSize:11,color:`rgb(${accent})`}}>→</span>
          </div>
        </Link>
        <button
          onClick={() => setDismissed(prev => new Set([...prev, seq.id]))}
          title="Dismiss"
          style={{
            flexShrink:0,width:28,height:28,borderRadius:8,border:'1px solid rgba(255,255,255,0.06)',
            background:'rgba(255,255,255,0.03)',color:'#4A4F6A',cursor:'pointer',
            fontSize:14,display:'flex',alignItems:'center',justifyContent:'center',
          }}>×</button>
      </div>
    )
  }

  const visibleReplied  = repliedSeqs.filter(s => !dismissed.has(s.id))
  const visibleDue      = dueToday.filter(s => !dismissed.has(s.id))
  const hasActions = visibleDue.length > 0 || visibleReplied.length > 0

  return (
    <div style={S.page}>
      {/* Header */}
      <div style={{marginBottom:28}}>
        <div style={{display:'flex',alignItems:'center',gap:7,marginBottom:10}}>
          <span style={{width:7,height:7,borderRadius:'50%',background:'#00F6FF',boxShadow:'0 0 6px rgba(0,246,255,0.6)',display:'inline-block',marginRight:4}}/>
          <span style={{fontSize:11,color:'#2a2d4a'}}>Live · {new Date().toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</span>
        </div>
        <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:16}}>
          <div>
            <h1 style={S.h1}>Good morning, Varghese</h1>
            <p style={S.sub}>Here&apos;s where everything stands today.</p>
          </div>
          <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:6,flexShrink:0}}>
            <button onClick={checkReplies} disabled={refreshing} style={{
              display:'flex',alignItems:'center',gap:7,
              padding:'9px 16px',borderRadius:10,cursor:refreshing?'not-allowed':'pointer',
              background:'rgba(34,211,165,0.08)',border:'1px solid rgba(34,211,165,0.2)',
              color:'#22d3a5',fontSize:12,fontWeight:700,opacity:refreshing?0.6:1,
              transition:'all 0.15s',
            }}>
              <span style={{fontSize:14,lineHeight:1}}>{refreshing ? '⟳' : '📬'}</span>
              {refreshing ? 'Checking inbox…' : 'Check for Replies'}
            </button>
            {refreshMsg && (
              <div style={{fontSize:11,color:'#22d3a5',textAlign:'right',maxWidth:200}}>{refreshMsg}</div>
            )}
          </div>
        </div>
      </div>

      {/* Outreach today stats */}
      <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:12,marginBottom:20}}>
        {[
          { label:'Sent Today',       value:sentToday.length,   color:'#a78bfa' },
          { label:'Replies',          value:repliedSeqs.length, color:'#22d3a5' },
          { label:'Follow-ups Due',   value:dueToday.length,    color:'#f87171' },
          { label:'Opened',           value:openedSeqs.length,  color:'#00F6FF' },
        ].map(c => (
          <div key={c.label} style={{...S.card, borderColor: c.label==='Follow-ups Due'&&dueToday.length>0 ? 'rgba(248,113,113,0.2)' : c.label==='Replies'&&repliedSeqs.length>0 ? 'rgba(34,211,165,0.2)' : 'rgba(255,255,255,0.05)'}}>
            <div style={{fontSize:11,fontWeight:600,color:'#2a2d4a',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:10}}>{c.label}</div>
            <div style={{fontSize:38,fontWeight:800,color:c.color,letterSpacing:'-0.03em',lineHeight:1}}>
              {loading ? '—' : c.value}
            </div>
          </div>
        ))}
      </div>

      {/* Action Queue */}
      {!loading && hasActions && (
        <div style={{...S.card, marginBottom:20, borderColor:'rgba(248,113,113,0.12)'}}>
          <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:14}}>
            <div style={{fontSize:14,fontWeight:700,color:'#fff'}}>Needs Your Attention</div>
            <span style={{fontSize:10,fontWeight:800,padding:'2px 9px',borderRadius:99,background:'rgba(248,113,113,0.12)',color:'#f87171'}}>
              {visibleDue.length + visibleReplied.length}
            </span>
          </div>
          {visibleReplied.map(s => <ActionCard key={s.id} seq={s} type="reply" />)}
          {visibleDue.map(s => <ActionCard key={s.id} seq={s} type="followup" />)}
        </div>
      )}

      {/* Main grid */}
      <div style={{display:'grid',gridTemplateColumns:'1fr 320px',gap:18}}>

        {/* Left column */}
        <div style={{display:'flex',flexDirection:'column',gap:14}}>

          {/* Pipeline */}
          <div style={S.card}>
            <div style={{fontSize:14,fontWeight:600,color:'#fff',marginBottom:16}}>Pipeline</div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:10}}>
              {[
                {label:'New',       val:stats.new,       color:'#a78bfa'},
                {label:'Contacted', val:stats.contacted, color:'#60a5fa'},
                {label:'Interested',val:stats.interested,color:'#22d3a5'},
                {label:'Clients',   val:stats.clients,   color:'#00F6FF'},
              ].map(p => (
                <div key={p.label} style={{textAlign:'center',padding:'14px 10px',borderRadius:10,background:'rgba(255,255,255,0.02)',border:'1px solid rgba(255,255,255,0.04)'}}>
                  <div style={{fontSize:28,fontWeight:800,color:p.color,lineHeight:1,marginBottom:6}}>{loading?'—':p.val}</div>
                  <div style={{fontSize:10,color:'#4A4F6A',textTransform:'uppercase',letterSpacing:'0.06em',fontWeight:600}}>{p.label}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Priority Leads */}
          <div style={S.card}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:16}}>
              <div>
                <div style={{fontSize:14,fontWeight:600,color:'#fff'}}>Priority Leads</div>
                <div style={{fontSize:12,color:'#4A4F6A',marginTop:2}}>Highest score — contact these first</div>
              </div>
              <Link href="/leads" style={{fontSize:12,color:'#00F6FF',textDecoration:'none',fontWeight:500}}>View all →</Link>
            </div>
            <div style={{display:'flex',flexDirection:'column',gap:4}}>
              {loading ? [1,2,3,4,5].map(i => <div key={i} style={{height:52,borderRadius:10,background:'#111120'}}/>)
              : leads.length === 0
                ? <div style={{textAlign:'center',padding:'32px 0',color:'#2a2d4a',fontSize:13}}>No leads yet.</div>
                : leads.map((l,i) => (
                <div key={l.id} style={{display:'flex',alignItems:'center',gap:12,padding:'10px 14px',borderRadius:10,background:'rgba(255,255,255,0.02)',border:'1px solid rgba(255,255,255,0.03)'}}>
                  <div style={{width:26,height:26,borderRadius:8,background:'rgba(0,246,255,0.08)',border:'1px solid rgba(0,246,255,0.15)',display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,fontWeight:700,color:'#00F6FF',flexShrink:0}}>{i+1}</div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:13,fontWeight:600,color:'#e8ecf0',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',...b}}>{l.full_name}</div>
                    <div style={{fontSize:11,color:'#4A4F6A',marginTop:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{l.title} · <span style={b}>{l.company}</span></div>
                  </div>
                  <div style={{display:'flex',alignItems:'center',gap:10,flexShrink:0}}>
                    {l.email && <span style={{fontSize:11,color:'#22d3a5'}}>✓ email</span>}
                    <span style={{fontSize:13,fontWeight:700,color:sc(l.score)}}>{l.score}<span style={{fontSize:11,color:'#2a2d4a',fontWeight:400}}>/10</span></span>
                    <span style={{fontSize:11,padding:'2px 8px',borderRadius:99,
                      background: l.status==='new'?'rgba(167,139,250,0.1)':l.status==='contacted'?'rgba(96,165,250,0.1)':'rgba(34,211,165,0.1)',
                      color:      l.status==='new'?'#a78bfa':l.status==='contacted'?'#60a5fa':'#22d3a5',
                    }}>{l.status}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right column */}
        <div style={{display:'flex',flexDirection:'column',gap:14}}>

          {/* Outreach meter */}
          <div style={S.card}>
            <div style={{fontSize:14,fontWeight:600,color:'#fff',marginBottom:6}}>Ready to Contact</div>
            <div style={{fontSize:11,color:'#4A4F6A',marginBottom:16}}>Leads with email, not yet contacted</div>
            <div style={{textAlign:'center',padding:'12px 0'}}>
              <div style={{fontSize:52,fontWeight:800,color: stats.needsContact>20?'#fb923c':'#00F6FF',letterSpacing:'-0.04em',lineHeight:1}}>
                {loading?'—':stats.needsContact}
              </div>
              <div style={{fontSize:12,color:'#4A4F6A',marginTop:6}}>leads waiting</div>
            </div>
            <Link href="/smart-outreach" style={{
              display:'block',textAlign:'center',padding:'10px',borderRadius:10,marginTop:8,
              background:'rgba(0,246,255,0.08)',border:'1px solid rgba(0,246,255,0.18)',
              color:'#00F6FF',fontSize:13,fontWeight:600,textDecoration:'none',
            }}>Open Smart Outreach →</Link>
          </div>

          {/* Quick Actions */}
          <div style={S.card}>
            <div style={{fontSize:14,fontWeight:600,color:'#fff',marginBottom:12}}>Quick Actions</div>
            {[
              {href:'/leads',         label:'View All Leads',  color:'#00F6FF', bg:'rgba(0,246,255,0.08)',   border:'rgba(0,246,255,0.18)'},
              {href:'/smart-outreach',label:'Smart Outreach',  color:'#60a5fa', bg:'rgba(96,165,250,0.08)',  border:'rgba(96,165,250,0.15)'},
              {href:'/pipeline',      label:'View Pipeline',   color:'#a78bfa', bg:'rgba(167,139,250,0.08)', border:'rgba(167,139,250,0.15)'},
            ].map(a => (
              <Link key={a.href} href={a.href} style={{display:'flex',alignItems:'center',gap:10,padding:'10px 14px',borderRadius:10,background:a.bg,border:`1px solid ${a.border}`,textDecoration:'none',marginBottom:6,color:a.color,fontSize:13,fontWeight:500}}>
                {a.label}
              </Link>
            ))}
          </div>

          {/* Total leads stat */}
          <div style={S.card}>
            <div style={{fontSize:11,...S.label,marginBottom:10}}>Total Leads</div>
            <div style={{fontSize:38,fontWeight:800,color:'#fff',letterSpacing:'-0.03em',lineHeight:1,marginBottom:6}}>
              {loading?'—':stats.total}
            </div>
            <div style={{fontSize:11,color:'#4A4F6A'}}>{stats.needsContact} need first contact</div>
          </div>

          {/* Data Cleanup */}
          <div style={{...S.card, borderColor:'rgba(248,113,113,0.1)'}}>
            <div style={{fontSize:14,fontWeight:600,color:'#fff',marginBottom:4}}>Old Data Cleanup</div>
            <div style={{fontSize:11,color:'#4A4F6A',marginBottom:14}}>Remove old Blendery-era email records. Leads kept — only sent logs deleted.</div>

            {cleanupDone ? (
              <div style={{padding:'14px',borderRadius:10,background:'rgba(34,211,165,0.06)',border:'1px solid rgba(34,211,165,0.2)'}}>
                <div style={{fontSize:13,fontWeight:700,color:'#22d3a5',marginBottom:4}}>✓ Cleanup complete</div>
                <div style={{fontSize:12,color:'#4A4F6A'}}>{cleanupDone.deleted} records deleted. All leads preserved.</div>
              </div>
            ) : cleanupPreview ? (
              <div>
                <div style={{padding:'12px 14px',borderRadius:10,background:'rgba(248,113,113,0.04)',border:'1px solid rgba(248,113,113,0.12)',marginBottom:12}}>
                  <div style={{fontSize:12,color:'#f87171',fontWeight:700,marginBottom:6}}>What will be deleted</div>
                  <div style={{fontSize:11,color:'#c8cad8',marginBottom:3}}>Records before <strong>{cleanupPreview.suggestedCutoff}</strong></div>
                  <div style={{fontSize:11,color:'#4A4F6A',marginBottom:3}}>
                    <strong style={{color:'#f87171'}}>{cleanupPreview.oldCount}</strong> old / {cleanupPreview.total} total records
                  </div>
                  {cleanupPreview.oldestRecords?.length > 0 && (
                    <div style={{fontSize:10,color:'#2a2d4a',marginTop:8,lineHeight:1.5}}>
                      Oldest: {new Date(cleanupPreview.oldestRecords[0].created_at).toLocaleDateString('en-GB')}<br/>
                      &ldquo;{cleanupPreview.oldestRecords[0].subject?.slice(0,40)||'(no subject)'}&rdquo;
                    </div>
                  )}
                </div>
                <div style={{display:'flex',gap:8}}>
                  <button onClick={runCleanup} disabled={cleanupConfirming} style={{
                    flex:1,padding:'9px',borderRadius:9,cursor:cleanupConfirming?'not-allowed':'pointer',fontSize:12,fontWeight:700,
                    background:'rgba(248,113,113,0.12)',border:'1px solid rgba(248,113,113,0.3)',color:'#f87171',
                    opacity:cleanupConfirming?0.6:1,
                  }}>{cleanupConfirming?'Deleting…':'Confirm Delete'}</button>
                  <button onClick={()=>setCleanupPreview(null)} style={{
                    padding:'9px 14px',borderRadius:9,cursor:'pointer',fontSize:12,
                    background:'rgba(255,255,255,0.03)',border:'1px solid rgba(255,255,255,0.08)',color:'#4A4F6A',
                  }}>Cancel</button>
                </div>
              </div>
            ) : (
              <button onClick={loadCleanupPreview} disabled={cleanupLoading} style={{
                width:'100%',padding:'10px',borderRadius:9,cursor:cleanupLoading?'not-allowed':'pointer',
                background:'rgba(248,113,113,0.06)',border:'1px solid rgba(248,113,113,0.15)',
                color:'#f87171',fontSize:12,fontWeight:600,opacity:cleanupLoading?0.6:1,
              }}>{cleanupLoading?'Loading…':'Preview Old Records →'}</button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
