import { NextResponse } from 'next/server'
import { ImapFlow } from 'imapflow'
import { createClient } from '@supabase/supabase-js'

function decodeWords(str) {
  if (!str) return ''
  return str.replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, charset, encoding, text) => {
    try {
      if (encoding.toUpperCase() === 'B') return Buffer.from(text, 'base64').toString('utf8')
      return text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (__, hex) => String.fromCharCode(parseInt(hex, 16)))
    } catch { return text }
  })
}

// GET /api/debug-replies
// No DB writes. Shows exactly what IMAP finds vs what leads table has.
// Use this to diagnose why a reply isn't being detected.
export async function GET() {
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    logger: false,
  })

  try {
    await client.connect()
    const lock = await client.getMailboxLock('INBOX')
    const inboxMessages = []

    try {
      const since = new Date()
      since.setDate(since.getDate() - 60)
      const uids = await client.search({ since }, { uid: true })
      const recentUids = uids.slice(-50)

      for await (const msg of client.fetch(recentUids, { envelope: true }, { uid: true })) {
        try {
          const fromAddr = msg.envelope?.from?.[0]?.address?.toLowerCase() || ''
          const fromName = decodeWords(msg.envelope?.from?.[0]?.name || '')
          const subject  = decodeWords(msg.envelope?.subject || '(no subject)')
          const date     = msg.envelope?.date || new Date()

          if (!fromAddr) continue
          if (fromAddr === process.env.SMTP_USER?.toLowerCase()) continue
          if (fromAddr.includes('noreply') || fromAddr.includes('no-reply') || fromAddr.includes('mailer-daemon')) continue

          inboxMessages.push({
            from: fromAddr,
            fromName,
            subject,
            date: date instanceof Date ? date.toISOString() : new Date(date).toISOString(),
          })
        } catch {}
      }
    } finally {
      lock.release()
    }

    await client.logout()

    // Look up ALL the from-addresses in Supabase
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    )

    const fromAddresses = [...new Set(inboxMessages.map(m => m.from))]

    // Check which addresses exist in leads
    const { data: matchedLeads } = fromAddresses.length > 0
      ? await supabase.from('leads').select('id, full_name, company, email, status').in('email', fromAddresses)
      : { data: [] }

    const matchedEmails = new Set((matchedLeads || []).map(l => l.email?.toLowerCase()))

    const matched    = inboxMessages.filter(m => matchedEmails.has(m.from))
    const unmatched  = inboxMessages.filter(m => !matchedEmails.has(m.from))

    // Also show all lead emails containing 'nye' for cross-reference
    const { data: nyeLeads } = await supabase
      .from('leads')
      .select('id, full_name, company, email, status')
      .ilike('company', '%nye%')

    const { data: nyeLeads2 } = await supabase
      .from('leads')
      .select('id, full_name, company, email, status')
      .ilike('full_name', '%nye%')

    return NextResponse.json({
      success: true,
      summary: {
        totalInboxMessages: inboxMessages.length,
        matchedLeads: matched.length,
        unmatchedAddresses: unmatched.length,
      },
      matched: matched.map(m => ({
        from: m.from,
        fromName: m.fromName,
        subject: m.subject,
        date: m.date,
        lead: matchedLeads?.find(l => l.email?.toLowerCase() === m.from),
      })),
      unmatched: unmatched.slice(0, 20),
      nyeLeadsInDB: [...(nyeLeads || []), ...(nyeLeads2 || [])].filter((v, i, a) => a.findIndex(x => x.id === v.id) === i),
    })

  } catch (err) {
    try { await client.logout() } catch {}
    return NextResponse.json({ success: false, error: err.message }, { status: 500 })
  }
}
