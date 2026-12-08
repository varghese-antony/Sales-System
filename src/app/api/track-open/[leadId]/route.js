import { createClient } from '@supabase/supabase-js'

// 1x1 transparent GIF — the tracking pixel
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

const BOT_UA_PATTERNS = [
  'googleimageproxy', 'googlebot', 'google image proxy',
  'yahoo pipes', 'yahoo! slurp', 'bingbot', 'msnbot',
  'facebookexternalhit', 'twitterbot', 'linkedinbot',
  'applebot', 'preview.mail', 'mail.ru', 'outlook-link-preview',
  'preview-link', 'proofpoint', 'barracuda', 'mimecast',
  'symantec messagelabs', 'ironport', 'postfix', 'sendgrid',
  'amazonaws', 'cloudflare', 'go-http-client', 'python-requests',
  'libwww', 'curl/', 'wget/',
]

export async function GET(request, { params }) {
  const { leadId } = await params

  // Filter bot/scanner User-Agents — Gmail's spam scanner pre-fetches pixels on delivery
  const ua = (request.headers.get('user-agent') || '').toLowerCase()
  const isBot = BOT_UA_PATTERNS.some(p => ua.includes(p))
  if (isBot || !ua) {
    return new Response(PIXEL, {
      status: 200,
      headers: {
        'Content-Type': 'image/gif',
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
      },
    })
  }

  // Log the open — only record first open, ignore repeats
  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    )
    const now = new Date().toISOString()

    // Update sequence — only if not already opened
    await supabase
      .from('sequences')
      .update({ opened_at: now })
      .eq('lead_id', leadId)
      .is('opened_at', null)
      .eq('complete', false)
      .eq('replied', false)

    // Update email_performance — mark most recent email for this lead as opened
    // Must select the row id first; .order().limit() is not valid on update()
    const { data: perfRow } = await supabase
      .from('email_performance')
      .select('id')
      .eq('lead_id', leadId)
      .eq('opened', false)
      .order('sent_at', { ascending: false })
      .limit(1)
      .single()
    if (perfRow?.id) {
      await supabase.from('email_performance').update({ opened: true }).eq('id', perfRow.id)
    }

  } catch {}

  // Always return the pixel image — even if DB update fails
  return new Response(PIXEL, {
    status: 200,
    headers: {
      'Content-Type': 'image/gif',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0',
    },
  })
}
