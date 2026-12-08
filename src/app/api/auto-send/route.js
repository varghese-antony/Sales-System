import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import nodemailer from 'nodemailer'
import { ImapFlow } from 'imapflow'
import { getNextDueAt } from '@/lib/send-window'
import { getPainData } from '@/lib/pain-map'
import { refineEmail } from '@/lib/email-rewriter'

// ── WARM-UP SCHEDULE ─────────────────────────────────────────────────────────
// Gradually increases daily send limit to build domain reputation.
// Cron fires once per day (13:00 UTC) so the daily limit IS the per-run limit.
function getDailyLimit(startDateStr) {
  const start = new Date(startDateStr)
  const daysSince = Math.floor((Date.now() - start.getTime()) / (1000 * 60 * 60 * 24))
  if (daysSince < 14) return 20   // Week 1–2: careful warm-up
  if (daysSince < 28) return 40   // Week 3–4: building reputation
  return 60                        // Month 2+: safe cruising speed
}

// ── EMAIL TEMPLATES ───────────────────────────────────────────────────────────
// 2 angles, rotated by lead index (variation).
// Rules: no em dashes, no "happy to", no tool names, no AI phrasing.
// Every bracket is filled from pain-map or falls back to DEFAULT_PAIN.
// Validation guard runs before send — if any field is empty, lead is skipped.

function buildEmailBody(variation, first, co, shortPain, proofStat, proofContext) {
  const angles = [
    // Angle A — Proof first, then connection
    `Hi ${first},

Worked with ${proofContext} a while back. Most of their time was going into ${shortPain}. Got ${proofStat} back every week without changing their tools or hiring anyone.

Looked at ${co} and it looks like a similar picture.

Is that something you are dealing with right now?

Varghese
{{SIGNATURE}}`,

    // Angle B — Situation first, proof second
    `Hi ${first},

Most founders I talk to are spending more time on ${shortPain} than they realise. It builds up quietly and nobody stops to map it until something breaks.

Worked with ${proofContext}. Got ${proofStat} back every week.

Is that the same story at ${co} right now?

Varghese
{{SIGNATURE}}`,
  ]
  return angles[variation % 2]
}

function buildEmailSubject(variation, first, co) {
  // Angle B uses company name as subject — cap at 20 chars or fall back to first name
  const coSubject = co.length <= 20 ? co : first
  return [first, coSubject][variation % 2]
}


function validateEmailFields(first, shortPain, proofStat, proofContext) {
  if (!first || !shortPain || !proofStat || !proofContext) return false
  if ([first, shortPain, proofStat, proofContext].some(f => f.trim() === '')) return false
  return true
}

// ── SMTP TRANSPORT ────────────────────────────────────────────────────────────
function createTransport() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.hostinger.com',
    port: parseInt(process.env.SMTP_PORT || '465'),
    secure: true,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  })
}

// Save sent email to Hostinger Sent folder
async function saveToSent(rawMessage) {
  const client = new ImapFlow({
    host: 'imap.hostinger.com',
    port: 993,
    secure: true,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    logger: false,
  })
  try {
    await client.connect()
    await client.append('Sent', rawMessage, ['\\Seen'])
    await client.logout()
  } catch { try { await client.logout() } catch {} }
}

// Logo only shown on follow-ups (step 2+). Cold step-1 emails are plain-text
// style — no images. Images on cold emails raise spam scores significantly.
const LOGO = `<img src="https://sales-system-blendery.vercel.app/blendery-logo.png" width="100" style="margin-bottom:8px;" alt="Blendery"/>`

// showLogo: false for initial cold email (step 1), true for follow-ups (step 2+)
function buildHtml(bodyText, leadId, showLogo = false) {
  const signatureHtml = `<p style="margin:0 0 4px 0;color:#1a1a1a;font-size:14px;line-height:1.6;"><a href="https://varghese-antony.netlify.app" style="color:#1a1a1a;text-decoration:none;">My work</a> &middot; <a href="https://linkedin.com/in/varghese-antony-/" style="color:#1a1a1a;text-decoration:none;">LinkedIn</a></p>`
  const processedBody = bodyText.replace('{{SIGNATURE}}', '\x00SIGNATURE\x00')
  const lines = processedBody.split('\n').map(l => {
    if (l === '\x00SIGNATURE\x00') return signatureHtml
    return l.trim() ? `<p style="margin:0 0 12px 0;color:#1a1a1a;font-size:14px;line-height:1.6;">${l}</p>` : '<br/>'
  }).join('')
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://sales-system-blendery.vercel.app'
  const pixel = `<img src="${appUrl}/api/track-open/${leadId}" width="1" height="1" style="display:none;" />`
  const unsubscribeUrl = `${appUrl}/api/unsubscribe/${leadId}`
  const siteUrl = 'https://varghese-antony.netlify.app'
  const shareMsg = encodeURIComponent(`Thought this might be useful for you: ${siteUrl}`)
  const waUrl = `https://wa.me/?text=${shareMsg}`
  const liUrl = `https://www.linkedin.com/in/varghese-antony-/`
  const fwdBody = encodeURIComponent(`Hey,\n\nThought of you when I saw this. He helps founders get out of the daily ops weeds so they can actually focus on growing the business.\n\n${siteUrl}\n\nIf it clicks, he has a 30 min call: cal.com/varghese-antony/30min\n\nMight be worth a quick look.\n`)
  const fwdUrl = `mailto:?subject=${encodeURIComponent('Thought of you')}&body=${fwdBody}`
  const noteUrl = `mailto:varghese.antonypt@gmail.com?subject=${encodeURIComponent('Note from your email')}&body=${encodeURIComponent('Hi Varghese,\n\n')}`
  return `<div style="font-family:Arial,sans-serif;">
    ${lines}
    <br/>
    ${showLogo ? LOGO : ''}
    <p style="margin:20px 0 0;font-family:Arial,sans-serif;font-size:13px;color:#888;line-height:1.6;">
      Know someone this might help? <a href="${fwdUrl}" style="color:#888;">Pass it on</a>, <a href="${waUrl}" style="color:#888;">share on WhatsApp</a> or <a href="${liUrl}" style="color:#888;">LinkedIn</a>. Not the right time? <a href="${noteUrl}" style="color:#888;">Drop me a note</a>.
    </p>
    <p style="margin:16px 0 0;font-family:Arial,sans-serif;font-size:11px;color:#aaa;line-height:1.6;">
      Varghese Antony &middot; <a href="${siteUrl}" style="color:#aaa;text-decoration:none;">varghese-antony.netlify.app</a><br/>
      <a href="${unsubscribeUrl}" style="color:#aaa;text-decoration:underline;">Unsubscribe</a> from future emails.
    </p>
    ${pixel}
  </div>`
}

// ── QUICK ENRICH — find email for a lead on the fly ──────────────────────────
// Lightweight version: only checks mailto links and plain emails on key pages
async function quickEnrich(lead, supabase) {
  const base = (lead.website.startsWith('http') ? lead.website : `https://${lead.website}`).replace(/\/$/, '')
  const domain = (() => {
    try { return new URL(base).hostname.replace(/^www\./, '') } catch { return null }
  })()
  if (!domain) return null

  const genericPrefixes = ['info','hello','contact','enquiries','sales','support','admin','mail','office','team']
  const pages = [base, `${base}/contact`, `${base}/about`, `${base}/contact-us`, `${base}/about-us`]

  let bestEmail = null

  for (const url of pages) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible)', 'Accept': 'text/html' },
        signal: AbortSignal.timeout(5000),
      })
      if (!res.ok) continue
      const html = await res.text()

      // mailto links first
      const mailtoMatches = [...html.matchAll(/mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi)]
      for (const m of mailtoMatches) {
        const email = m[1].toLowerCase()
        if (!email.endsWith(`@${domain}`)) continue
        const prefix = email.split('@')[0]
        if (!genericPrefixes.includes(prefix)) { bestEmail = email; break }
        if (!bestEmail) bestEmail = email // keep generic as fallback
      }
      if (bestEmail && !genericPrefixes.includes(bestEmail.split('@')[0])) break

      // Plain text emails
      const text = html.replace(/<[^>]+>/g, ' ')
      const matches = [...text.matchAll(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g)]
      for (const m of matches) {
        const email = m[0].toLowerCase()
        if (!email.endsWith(`@${domain}`)) continue
        if (email.includes('.png') || email.includes('.js')) continue
        const prefix = email.split('@')[0]
        if (!genericPrefixes.includes(prefix)) { bestEmail = email; break }
        if (!bestEmail) bestEmail = email
      }
      if (bestEmail && !genericPrefixes.includes(bestEmail.split('@')[0])) break
    } catch {}
    await new Promise(r => setTimeout(r, 300))
  }

  // Save the found email back to the lead in Supabase
  if (bestEmail) {
    await supabase.from('leads').update({ email: bestEmail }).eq('id', lead.id)
  }

  return bestEmail || null
}

// ── MAIN HANDLER ─────────────────────────────────────────────────────────────
export async function POST(request) {
  // Allow Vercel cron (with or without CRON_SECRET set) and manual UI triggers
  // This is an internal-only endpoint — no sensitive data exposed, just sends emails
  // to leads already in our own DB using our own SMTP credentials

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  )

  // ── Check if auto-send is enabled ──────────────────────────────────
  const { data: settings } = await supabase
    .from('settings')
    .select('key, value')
    .in('key', ['auto_send_enabled', 'auto_send_start_date'])

  const settingsMap = Object.fromEntries((settings || []).map(s => [s.key, s.value]))
  if (settingsMap['auto_send_enabled'] !== 'true') {
    return NextResponse.json({ success: true, skipped: true, reason: 'Auto-send is disabled' })
  }

  const startDate = settingsMap['auto_send_start_date'] || new Date().toISOString()
  const dailyLimit = getDailyLimit(startDate)

  // ── Count emails sent today ─────────────────────────────────────────
  const todayStart = new Date()
  todayStart.setUTCHours(0, 0, 0, 0)

  const { count: sentToday } = await supabase
    .from('sequences')
    .select('*', { count: 'exact', head: true })
    .gte('created_at', todayStart.toISOString())
    .eq('step', 1)

  const toSendThisRun = Math.max(0, dailyLimit - (sentToday || 0))

  if (toSendThisRun <= 0) {
    return NextResponse.json({ success: true, skipped: true, reason: `Daily limit of ${dailyLimit} already reached`, sentToday })
  }

  // ── Pick leads to email ─────────────────────────────────────────────
  // Strategy: query leads WITH emails first (targeted, no enrichment delay).
  // Only attempt quickEnrich on the remaining gap — and only if short.
  // Previous bug: fetching all new leads in one query hit Supabase's 1000-row
  // default limit. The top-1000 by score had only ~14 with emails, so quickEnrich
  // kicked in and tried to scrape 60 websites (~1500s worst case), timing out
  // Vercel's 300s limit before a single email was sent.

  // Contacted lead IDs (race-condition guard for simultaneous cron+manual triggers)
  const { data: contactedSeqs } = await supabase
    .from('sequences')
    .select('lead_id')
  const contactedIds = new Set((contactedSeqs || []).map(s => s.lead_id))

  // First pass: leads that already have an email — no enrichment needed
  const { data: readyLeads } = await supabase
    .from('leads')
    .select('id, full_name, first_name, company, email, industry, country, website, notes')
    .eq('status', 'new')
    .not('email', 'is', null)
    .order('score', { ascending: false })
    .order('created_at', { ascending: true })
    .limit(toSendThisRun * 2) // 2× buffer to absorb the contactedIds filter

  const ready = (readyLeads || []).filter(l => !contactedIds.has(l.id))

  // Second pass: enrich leads without emails only if we still need more
  const stillNeeded = toSendThisRun - ready.length
  const enriched = []

  if (stillNeeded > 0) {
    const { data: enrichLeads } = await supabase
      .from('leads')
      .select('id, full_name, first_name, company, email, industry, country, website, notes')
      .eq('status', 'new')
      .is('email', null)
      .not('website', 'is', null)
      .order('score', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(stillNeeded * 3)

    const enrichCandidates = (enrichLeads || []).filter(l => !contactedIds.has(l.id))

    for (const lead of enrichCandidates) {
      if (enriched.length >= stillNeeded) break
      try {
        const email = await quickEnrich(lead, supabase)
        if (email) enriched.push({ ...lead, email })
      } catch {}
      await new Promise(r => setTimeout(r, 500))
    }
  }

  const batch = [...ready, ...enriched].slice(0, toSendThisRun)

  if (batch.length === 0) {
    return NextResponse.json({
      success: true,
      skipped: true,
      reason: 'No leads ready — add emails manually or run Enrich All',
      readyCount: ready.length,
      enrichableCount: 0,
    })
  }

  // ── Send emails ─────────────────────────────────────────────────────
  const transport = createTransport()
  let sent = 0
  let failed = 0
  const results = []

  // Pre-load recent outreach sends to guard against race condition:
  // if manual trigger + cron fire at the same time, both could pick the same
  // leads before either has written to the sequences table. Checking outreach
  // here gives a second layer of protection — if an email was sent in the
  // last 24h for this lead, we skip it.
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { data: recentOutreach } = await supabase
    .from('outreach')
    .select('lead_id')
    .gte('created_at', twentyFourHoursAgo)
    .eq('status', 'sent')

  const recentlySentIds = new Set((recentOutreach || []).map(o => o.lead_id))

  for (const lead of batch) {
    // Skip if we already sent to this lead in the last 24h (race condition guard)
    if (recentlySentIds.has(lead.id)) {
      results.push({ company: lead.company, email: lead.email, status: 'skipped', reason: 'already sent in last 24h' })
      continue
    }

    try {
      // ── First-name quality gate ────────────────────────────────────────────
      // If first_name is a real human name → use it.
      // If first_name is null but email prefix looks like a person (e.g. rich@, drew@,
      //   firstname.lastname@) → extract and use it. This rescues leads where enrichment
      //   found an email but couldn't parse the first name from the page.
      // If first_name is bad BUT the email is a known generic inbox (info@, hello@, etc.)
      //   → fall back to "{Company} team" so the email still reads naturally.
      // If first_name is bad AND email is not a generic inbox → skip entirely,
      //   because we can't address the email without looking spammy.

      // Try to infer first name from email prefix when first_name is missing
      let inferredFirst = null
      if (!lead.first_name) {
        const emailPfx = (lead.email || '').split('@')[0]
        const GENERIC_EMAIL_PFXS = new Set([
          'info','hello','contact','enquiries','enquire','sales','support','admin',
          'mail','office','team','hi','hey','help','welcome','reception','ops',
          'operations','hr','jobs','careers','media','press','pr','legal',
          'finance','billing','accounts','general','email','noreply','service',
          'services','inquiry','enquiry','marketing','digitalmarketing',
          'collaborate','projects','salesenq','clientservices','customersupport',
        ])
        if (/^[a-zA-Z]{2,}\.[a-zA-Z]{2,}$/.test(emailPfx)) {
          // firstname.lastname@ pattern — take the first part
          const firstName = emailPfx.split('.')[0]
          if (firstName.length >= 2 && !GENERIC_EMAIL_PFXS.has(firstName.toLowerCase())) {
            inferredFirst = firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase()
          }
        } else if (/^[a-zA-Z]{3,7}$/.test(emailPfx) && !GENERIC_EMAIL_PFXS.has(emailPfx.toLowerCase())) {
          // Single short word (3–7 chars) that isn't a generic prefix → likely a first name
          inferredFirst = emailPfx.charAt(0).toUpperCase() + emailPfx.slice(1).toLowerCase()
        }
      }

      const BAD_FIRST_NAMES = new Set([
        '','there','the','a','an','and','or','of','in','at','for','with',
        'ltd','llc','inc','co','corp','pty','group','agency','digital','media',
        'solutions','tech','technologies','consulting','services','global',
        'international','studio','studios','design','creative','marketing',
        'management','new','old','one','two','three','four','five','six',
        'seven','eight','nine','ten','first','second','third',
      ])
      const GENERIC_PREFIXES = new Set([
        'info','hello','contact','enquiries','enquire','sales','support','admin',
        'mail','office','team','hi','hey','help','welcome','reception','ops',
        'operations','hr','jobs','careers','media','press','pr','legal',
        'finance','billing','accounts','general','newbusiness','clientimpact',
        'collective','hoot','speaktosleek','talktous','dispatch','faculty',
        'future','events','secretariat','charities','lainfo','moscowoffice',
        'vietnam','london','melbourne','salesteam','email','newbusiness',
        'techsupport','tech','service','services','enquiry','inquiry',
        'clientservices','customerservice','customersupport','noreply',
      ])
      const rawFirst = (lead.first_name || inferredFirst || '').trim()
      const emailPrefix = (lead.email || '').split('@')[0].toLowerCase().replace(/[^a-z]/g, '')
      const firstIsBad = !rawFirst || BAD_FIRST_NAMES.has(rawFirst.toLowerCase()) || rawFirst.split(' ').length > 2

      let first
      if (!firstIsBad) {
        first = rawFirst
      } else if (GENERIC_PREFIXES.has(emailPrefix)) {
        const co_short = (lead.company || '').replace(/\s*(ltd|llc|inc|pty|co|corp|group|digital|media|agency|solutions|tech|technologies|consulting|services|global|international|studio|studios|design|creative|marketing|management|plc|limited|pty ltd)\.?$/i, '').trim()
        first = co_short ? `Team at ${co_short}` : 'Team'
      } else {
        results.push({ company: lead.company, email: lead.email, status: 'skipped', reason: `bad first_name: "${rawFirst || 'empty'}" — fix in leads table` })
        continue
      }
      const co = lead.company || 'your company'
      const variation = Math.floor(Math.random() * 2)

      // Pull industry-specific pain data, fall back to DEFAULT_PAIN if unknown
      const { shortPain, proofStat, proofContext } = getPainData(lead.industry)

      // Validate all fields before building the email — skip if any are empty
      if (!validateEmailFields(first, shortPain, proofStat, proofContext)) {
        results.push({ company: lead.company, email: lead.email, status: 'skipped', reason: 'missing pain-map fields — check industry value in leads table' })
        continue
      }

      const subject = buildEmailSubject(variation, first, co)
      const bodyText = buildEmailBody(variation, first, co, shortPain, proofStat, proofContext)

      // Pull cached scrape/signal data if Varghese already researched this lead.
      // On cache miss these are empty arrays — refineEmail still runs the AI-tell
      // detector, it just skips the personalisation scoring.
      const domain = lead.website ? lead.website.replace(/^https?:\/\//, '').replace(/\/$/, '') : null
      let siteData = []
      let leadSignals = []
      if (domain) {
        try {
          const { data: cs } = await supabase.from('settings').select('value').eq('key', `scrape_cache:${domain}`).single()
          if (cs?.value) siteData = JSON.parse(cs.value)
        } catch {}
        try {
          const sk = `signal_cache:${lead.company.toLowerCase().replace(/\s+/g, '_')}`
          const { data: csig } = await supabase.from('settings').select('value').eq('key', sk).single()
          if (csig?.value) leadSignals = JSON.parse(csig.value)
        } catch {}
      }

      // Run the evaluator + rewriter pipeline — same path as manual research.
      // This is the fix for the critical split: auto-send was using raw templates;
      // it now runs every email through the refinement loop before sending.
      const leadData = { first, company: co, industry: lead.industry, country: lead.country }
      const refined = refineEmail(subject, bodyText, leadData, siteData, leadSignals)
      const finalSubject = refined.subject
      const finalBody = refined.body

      const html = buildHtml(finalBody, lead.id, false) // no logo on cold step-1

      const plainBody = finalBody.replace('{{SIGNATURE}}', 'varghese-antony.netlify.app\nlinkedin.com/in/varghese-antony-/')
      const info = await transport.sendMail({
        from: `Varghese Antony <${process.env.SMTP_USER}>`,
        to: lead.email,
        subject: finalSubject,
        text: plainBody,
        html,
      })

      const messageId = info.messageId
      const now = new Date()

      // Create sequence record
      await supabase.from('sequences').insert({
        lead_id: lead.id,
        angle_number: 2,
        step: 1,
        last_sent_at: now.toISOString(),
        next_due_at: getNextDueAt(lead.country, 3),
        original_subject: finalSubject,
        original_message_id: messageId,
        replied: false,
        complete: false,
      })

      // Update lead status
      await supabase.from('leads').update({ status: 'contacted' }).eq('id', lead.id)

      // Write to outreach table so QA Check 7 (email_pipeline) can monitor auto-send
      // Previously only manual smart-outreach sends wrote here — this was a monitoring gap.
      supabase.from('outreach').insert({
        lead_id: lead.id,
        type: 'email',
        subject: finalSubject,
        message: plainBody,
        status: 'sent',
      }).then(() => {}).catch(() => {})

      // Write to email_performance so QA Check 19 shows real data.
      // Awaited so errors surface in system_errors rather than being swallowed.
      const { error: perfErr } = await supabase.from('email_performance').insert({
        lead_id: lead.id,
        sequence_step: 1,
        subject: finalSubject,
        body: plainBody,
        ai_score: refined.aiScore,
        personalisation_score: refined.personalisationScore,
        angle_number: 2,
        industry: lead.industry || null,
        country: lead.country || null,
        sent_at: now.toISOString(),
        opened: false,
        replied: false,
      })
      if (perfErr) {
        await supabase.from('system_errors').insert({
          source: 'auto-send',
          type: 'email-performance-insert-failed',
          message: perfErr.message,
          context: JSON.stringify({ lead_id: lead.id, code: perfErr.code, details: perfErr.details }),
        }).catch(() => {})
      }

      // Save to Sent folder (best effort)
      try {
        const raw = Buffer.from(
          `From: Varghese Antony <${process.env.SMTP_USER}>\r\n` +
          `To: ${lead.email}\r\n` +
          `Subject: ${finalSubject}\r\n` +
          `MIME-Version: 1.0\r\n` +
          `Content-Type: text/html; charset=utf-8\r\n\r\n` +
          html
        )
        await saveToSent(raw)
      } catch {}

      sent++
      results.push({ company: co, email: lead.email, status: 'sent' })

      // Random 2–4s gap between sends — looks human, avoids rate limits,
      // keeps a 20-email batch under 90s total (safe within 240s caller timeout)
      await new Promise(r => setTimeout(r, 2000 + Math.floor(Math.random() * 2000)))

    } catch (err) {
      failed++
      const errMsg = err.message || String(err)
      results.push({ company: lead.company, email: lead.email, status: 'failed', error: errMsg })
      // Log to system_errors so QA health check surfaces the real SMTP error
      await supabase.from('system_errors').insert({
        source: 'auto-send',
        type: 'smtp-send-failed',
        message: errMsg,
        context: JSON.stringify({ email: lead.email, company: lead.company }),
      }).catch(() => {})
    }
  }

  return NextResponse.json({
    success: true,
    sent,
    failed,
    sentToday: (sentToday || 0) + sent,
    dailyLimit,
    queueRemaining: Math.max(0, (ready.length + enriched.length) - batch.length),
    results,
  })
}
