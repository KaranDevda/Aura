const TZ = 'Asia/Kolkata'

export const ms = (v: number | null | undefined) => (v == null ? '–' : v >= 10000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v).toLocaleString('en-IN')} ms`)
export const pct = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 100)}%`)
export const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
export const shortDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
export const longDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
export const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
export const duration = (s: number | null | undefined) => (s == null ? '–' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`)
export const LANG: Record<string, string> = { en: 'English', hi: 'Hindi', hinglish: 'Hinglish' }
export const OUTCOME: Record<string, string> = {
  order_cancelled: 'Order cancelled', status_given: 'Status given', ticket: 'Ticket created',
  booked: 'Booked', rescheduled: 'Rescheduled', cancelled: 'Booking cancelled', answered: 'Question answered', callback: 'Callback requested',
  handoff: 'Sent to team', unanswered: 'No answer found', no_action: 'No action',
}
export const outcomesFor = (kind: string) => Object.entries(OUTCOME).filter(([k]) => !(kind === 'commerce' ? ['booked', 'rescheduled', 'cancelled'] : ['order_cancelled', 'status_given', 'ticket']).includes(k))
export const TOOL: Record<string, string> = {
  lookup_order: 'Look up order', get_delivery_status: 'Delivery status', get_cancellation_eligibility: 'Cancellation check', cancel_order: 'Cancel order',
  get_return_status: 'Return status', get_refund_status: 'Refund status', create_support_ticket: 'Create ticket',
  search_support_knowledge: 'Search knowledge', check_availability: 'Check availability', create_booking: 'Create booking', find_booking: 'Find booking',
  reschedule_booking: 'Reschedule booking', cancel_booking: 'Cancel booking', create_callback: 'Request callback', handoff_to_human: 'Send to team',
}
export const TOOLS_FOR: Record<string, string[]> = {
  commerce: ['lookup_order', 'get_delivery_status', 'get_cancellation_eligibility', 'cancel_order', 'get_return_status', 'get_refund_status', 'search_support_knowledge', 'create_support_ticket', 'create_callback', 'handoff_to_human'],
  appointments: ['check_availability', 'create_booking', 'find_booking', 'reschedule_booking', 'cancel_booking', 'search_support_knowledge', 'create_callback', 'handoff_to_human'],
}
export const ORDER_STATUS: Record<string, string> = { placed: 'Placed', packed: 'Packed', shipped: 'Shipped', out_for_delivery: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled' }
export const PROVIDER: Record<string, string> = {
  sarvam: 'Sarvam', deepgram: 'Deepgram', cartesia: 'Cartesia', elevenlabs: 'ElevenLabs', browser: 'Browser', macos: 'macOS voice', typed: 'Typed', none: 'Off',
}
export const inr = (v: number) => `₹${v.toLocaleString('en-IN')}`
export const words = (s: string) => { const t = s.replaceAll('_', ' '); return t.charAt(0).toUpperCase() + t.slice(1) }
export const EVENT: Record<string, string> = {
  customer_spoke: 'Customer finished speaking', customer_typed: 'Customer typed', stt_completed: 'Speech turned into text', model_started: 'Model started', first_token: 'First token',
  turn_accepted: 'Turn accepted', tool_called: 'Tool called', tool_returned: 'Tool returned', tool_blocked: 'Tool held or blocked', tts_started: 'Voice started', audio_received: 'First audio received',
  audio_played: 'Audio heard', interrupted: 'Customer interrupted',
}

const BLOCKED: Record<string, string> = {
  confirmation_required: 'Held until the customer says yes', availability_check_required: 'Blocked: availability must be checked first', verification_required: 'Blocked: customer not verified yet',
  verification_locked: 'Blocked: too many wrong attempts', order_id_not_given: 'Blocked: the customer did not say this order ID', digits_not_given: 'Blocked: the customer did not say these digits',
}

/** One readable line about what a tool did. */
export function toolSummary(name: string, status: string, r: Record<string, any>): string {
  if (BLOCKED[r.code]) return BLOCKED[r.code]
  if (status !== 'ok') return String(r.message ?? 'Failed')
  if (name === 'lookup_order' || name === 'get_delivery_status') return `${r.order_id}: ${ORDER_STATUS[r.status] ?? r.status}${r.expected_on && r.status !== 'cancelled' ? `, expected ${longDay(r.expected_on)}` : ''}${r.verified ? '. Customer verified' : ''}`
  if (name === 'get_cancellation_eligibility') return `${r.order_id}: ${r.eligible ? 'can be cancelled' : 'cannot be cancelled'}. ${r.reason ?? ''}`
  if (name === 'cancel_order') return `${r.order_id} cancelled. Reference ${r.cancel_reference}${r.refund ? `, refund ${inr(r.refund.amount_inr)}` : ''}`
  if (name === 'get_return_status' || name === 'get_refund_status') return r.found ? `${r.reference}: ${words(r.status)}${r.amount_inr ? `, ${inr(r.amount_inr)}` : ''}` : String(r.message ?? 'Nothing found')
  if (name === 'create_support_ticket') return `${r.ticket}, ${words(r.category ?? 'other')}`
  if (name === 'check_availability') return r.slots?.length ? `Open: ${r.slots.map(clock).join(', ')}` : 'Fully booked'
  if (name === 'search_support_knowledge') return r.found ? `Found: ${r.passages.map((p: any) => p.title).join('; ')}` : 'No answer in the knowledge base'
  if (name === 'find_booking') return `${r.bookings?.length ?? 0} found`
  if (r.booking) return `${r.booking.reference}, ${longDay(r.booking.date)} at ${clock(r.booking.time)}`
  return 'Saved'
}
