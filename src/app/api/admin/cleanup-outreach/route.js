import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

// GET  — preview: returns count + date range of records that would be deleted
// POST — confirm: { confirm: true, before: 'YYYY-MM-DD' } deletes them

export async function GET() {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  )

  // Find the oldest and newest records in the outreach table
  const { data: oldest } = await supabase
    .from('outreach')
    .select('id, created_at, subject, type, status')
    .order('created_at', { ascending: true })
    .limit(5)

  const { data: newest } = await supabase
    .from('outreach')
    .select('id, created_at, subject, type, status')
    .order('created_at', { ascending: false })
    .limit(5)

  // Count total records
  const { count: total } = await supabase
    .from('outreach')
    .select('id', { count: 'exact', head: true })

  // Suggest a cutoff: everything before 45 days ago (before the Gmail switch era)
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - 45)
  const cutoffStr = cutoff.toISOString().split('T')[0]

  const { count: oldCount } = await supabase
    .from('outreach')
    .select('id', { count: 'exact', head: true })
    .lt('created_at', cutoff.toISOString())

  return NextResponse.json({
    success: true,
    total,
    oldCount,
    suggestedCutoff: cutoffStr,
    oldestRecords: oldest || [],
    newestRecords: newest || [],
  })
}

export async function POST(req) {
  const { confirm, before } = await req.json()

  if (!confirm || !before) {
    return NextResponse.json({ error: 'Must pass { confirm: true, before: "YYYY-MM-DD" }' }, { status: 400 })
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  )

  const cutoffDate = new Date(before + 'T00:00:00.000Z')
  if (isNaN(cutoffDate.getTime())) {
    return NextResponse.json({ error: 'Invalid date format' }, { status: 400 })
  }

  // Count what will be deleted
  const { count: willDelete } = await supabase
    .from('outreach')
    .select('id', { count: 'exact', head: true })
    .lt('created_at', cutoffDate.toISOString())

  // Delete old outreach records
  const { error: outreachErr } = await supabase
    .from('outreach')
    .delete()
    .lt('created_at', cutoffDate.toISOString())

  if (outreachErr) {
    return NextResponse.json({ error: outreachErr.message }, { status: 500 })
  }

  // Also clean email_performance records for the same period
  const { error: perfErr } = await supabase
    .from('email_performance')
    .delete()
    .lt('sent_at', cutoffDate.toISOString())

  return NextResponse.json({
    success: true,
    deleted: willDelete,
    emailPerfCleaned: !perfErr,
    cutoff: before,
  })
}
