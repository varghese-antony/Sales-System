import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

// GET  — preview: find lead by company keyword, show current email
// POST — { company: 'keyword', email: 'new@email.com' } — update email

export async function GET(req) {
  const { searchParams } = new URL(req.url)
  const company = searchParams.get('company') || 'nye'

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  )

  const { data: leads } = await supabase
    .from('leads')
    .select('id, full_name, company, email, status')
    .ilike('company', `%${company}%`)
    .limit(10)

  return NextResponse.json({ found: leads || [] })
}

export async function POST(req) {
  const { company, email } = await req.json()

  if (!company || !email) {
    return NextResponse.json({ error: 'Need { company, email }' }, { status: 400 })
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  )

  // Find the lead
  const { data: leads } = await supabase
    .from('leads')
    .select('id, full_name, company, email, status')
    .ilike('company', `%${company}%`)
    .limit(5)

  if (!leads || leads.length === 0) {
    return NextResponse.json({ error: `No lead found with company matching "${company}"` }, { status: 404 })
  }

  if (leads.length > 1) {
    return NextResponse.json({
      error: 'Multiple leads matched — be more specific',
      matches: leads,
    }, { status: 400 })
  }

  const lead = leads[0]
  const oldEmail = lead.email

  const { error } = await supabase
    .from('leads')
    .update({ email: email.toLowerCase().trim() })
    .eq('id', lead.id)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    lead: lead.full_name,
    company: lead.company,
    oldEmail,
    newEmail: email.toLowerCase().trim(),
    message: 'Email updated. Now hit Check for Replies on the Dashboard.',
  })
}
