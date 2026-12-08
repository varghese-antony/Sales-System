import { NextResponse } from 'next/server'
import nodemailer from 'nodemailer'
import { createClient } from '@supabase/supabase-js'
import { logError } from '@/lib/log-error'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req) {
  const { leadId, to, subject, body, inReplyTo, references } = await req.json()

  if (!to || !subject || !body) {
    return NextResponse.json({ success: false, error: 'Missing fields' }, { status: 400 })
  }

  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  })

  const mailOptions = {
    from: `"Varghese Antony" <${process.env.SMTP_USER}>`,
    to,
    subject,
    text: body,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.75;color:#222;">${
      body
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .split(/\n\n+/)
        .map(p => `<p style="margin:0 0 14px;">${p.replace(/\n/g, '<br/>')}</p>`)
        .join('')
    }</div>`,
  }

  if (inReplyTo) mailOptions.inReplyTo = inReplyTo
  if (references) mailOptions.references = references

  try {
    await transporter.sendMail(mailOptions)
  } catch (err) {
    await logError('reply-email', 'smtp-send-failed', err, { to, subject })
    return NextResponse.json({ success: false, error: err.message }, { status: 500 })
  }

  // Store sent reply in outreach table
  if (leadId && UUID_REGEX.test(leadId)) {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    )
    await supabase.from('outreach').insert({
      lead_id: leadId,
      type: 'reply_sent',
      subject,
      message: body.slice(0, 300),
      status: 'sent',
    })
  }

  return NextResponse.json({ success: true })
}
