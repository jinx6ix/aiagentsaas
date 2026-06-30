// ============================================================
// SafariSaaS — Complete TypeScript Types
// ============================================================

export type UserRole = 'director' | 'admin' | 'user'
export type UserStatus = 'pending' | 'active' | 'suspended' | 'deactivated'
export type PlanType = 'per_seat' | 'flat_rate' | 'usage_based' | 'freemium'
export type PlanTier = 'starter' | 'professional' | 'agency'
export type BillingInterval = 'monthly' | 'annual'
export type BookingStatus = 'enquiry' | 'quoted' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled'
export type PaymentStatus = 'pending' | 'partial' | 'paid' | 'refunded' | 'failed'
export type PaymentMethod = 'mpesa' | 'stripe' | 'bank_transfer' | 'paypal' | 'cash'
export type TaskStatus = 'pending' | 'accepted' | 'in_progress' | 'completed' | 'overdue' | 'cancelled'
export type NotificationChannel = 'in_app' | 'email' | 'whatsapp'
export type NotificationStatus = 'queued' | 'sent' | 'delivered' | 'failed' | 'read'
export type RecordPermissionStatus = 'pending' | 'approved' | 'denied' | 'revoked' | 'expired'
export type ItinerarySource = 'pdf' | 'url' | 'embed' | 'manual' | 'form'
export type RoomType = 'single' | 'double' | 'triple'
export type CostingTier = 'budget' | 'mid_range' | 'luxury' | 'custom'
export type VehicleStatus = 'available' | 'assigned' | 'maintenance' | 'retired'
export type GuideStatus = 'available' | 'assigned' | 'off_duty' | 'inactive'
export type SeverityLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal'
export type FlagType = 'speed_anomaly' | 'duplicate_pattern' | 'patterned_values' | 'manual'
export type FlagStatus = 'open' | 'dismissed' | 'escalated'
export type SeasonType = 'peak' | 'high' | 'low' | 'shoulder'
export type FlyerFormat = 'a4_pdf' | 'instagram' | 'facebook' | 'whatsapp_jpeg'
export type AuditAction = 'insert' | 'update' | 'delete' | 'restore' | 'login' | 'logout' | 'permission_grant' | 'permission_deny' | 'flag_raise' | 'flag_dismiss'

// ─── TENANT ──────────────────────────────────────────────────
export interface Tenant {
  id: string
  name: string
  slug: string
  company_code: string
  logo_url: string | null
  primary_color: string
  email: string
  phone: string | null
  whatsapp_number: string | null
  country: string
  timezone: string
  plan_type: PlanType
  plan_tier: PlanTier
  billing_interval: BillingInterval | null
  seat_limit: number | null
  seats_used: number
  seats_pending: number
  stripe_customer_id: string | null
  stripe_subscription_id: string | null
  mpesa_paybill: string | null
  trial_ends_at: string | null
  is_active: boolean
  is_suspended: boolean
  suspended_reason: string | null
  created_at: string
  updated_at: string
}

// ─── USER ─────────────────────────────────────────────────────
export interface User {
  id: string
  tenant_id: string
  auth_id: string | null
  email: string
  full_name: string
  phone: string | null
  whatsapp_number: string
  avatar_url: string | null
  role: UserRole
  status: UserStatus
  invited_by: string | null
  verified_by: string | null
  verified_at: string | null
  rejection_reason: string | null
  last_seen_at: string | null
  last_ip: string | null
  last_device: string | null
  mfa_enabled: boolean
  session_fingerprint: string | null
  created_at: string
  updated_at: string
}

export interface Session {
  id: string
  user_id: string
  tenant_id: string
  ip_address: string | null
  device: string | null
  browser: string | null
  location: string | null
  fingerprint: string | null
  logged_in_at: string
  logged_out_at: string | null
  last_heartbeat_at: string
  is_active: boolean
  created_at: string
}

// ─── TASK ─────────────────────────────────────────────────────
export interface Task {
  id: string
  tenant_id: string
  title: string
  description: string | null
  assigned_to: string
  assigned_by: string
  client_id: string | null
  booking_id: string | null
  status: TaskStatus
  due_at: string | null
  accepted_at: string | null
  completed_at: string | null
  handover_at: string | null
  notes: string | null
  deleted_at: string | null
  deleted_by: string | null
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
  // joins
  assignee?: User
  assigner?: User
  client?: Client
}

export interface RecordPermission {
  id: string
  tenant_id: string
  requester_id: string
  owner_id: string
  table_name: string
  record_id: string
  status: RecordPermissionStatus
  requested_at: string
  responded_at: string | null
  granted_at: string | null
  expires_at: string | null
  revoked_at: string | null
  denial_reason: string | null
  created_at: string
  updated_at: string
  // joins
  requester?: User
  owner?: User
}

// ─── NOTIFICATION ─────────────────────────────────────────────
export interface Notification {
  id: string
  tenant_id: string
  recipient_id: string
  sender_id: string | null
  title: string
  body: string
  type: string
  data: Record<string, unknown>
  read_at: string | null
  created_at: string
}

export interface NotificationLog {
  id: string
  tenant_id: string
  notification_id: string | null
  recipient_id: string | null
  channel: NotificationChannel
  status: NotificationStatus
  provider: string | null
  provider_id: string | null
  attempt_count: number
  last_error: string | null
  sent_at: string | null
  delivered_at: string | null
  failed_at: string | null
  created_at: string
  updated_at: string
}

// ─── ITINERARY ────────────────────────────────────────────────
export interface ItineraryDay {
  day: number
  title: string
  destination: string
  activities: string[]
  accommodation: string | null
  meals: {
    breakfast: boolean
    lunch: boolean
    dinner: boolean
  }
  transport: string | null
  notes: string | null
}

export interface StructuredItinerary {
  title: string
  days: ItineraryDay[]
  destinations: string[]
  highlights: string[]
  inclusions: string[]
  exclusions: string[]
  pricing_signals: Record<string, unknown>
}

export interface Itinerary {
  id: string
  tenant_id: string
  title: string
  source: ItinerarySource
  source_url: string | null
  source_url_hash: string | null
  raw_content: string | null
  structured_json: StructuredItinerary
  days_count: number | null
  destinations: string[] | null
  highlights: string[] | null
  inclusions: string[] | null
  exclusions: string[] | null
  status: string
  synced_at: string | null
  deleted_at: string | null
  deleted_by: string | null
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
}

// ─── BOOKING ──────────────────────────────────────────────────
export interface Booking {
  id: string
  tenant_id: string
  reference: string
  itinerary_id: string | null
  client_id: string | null
  status: BookingStatus
  travel_start: string | null
  travel_end: string | null
  pax_adults: number
  pax_children: number
  special_requests: string | null
  internal_notes: string | null
  total_cost: number | null
  currency: string
  payment_status: PaymentStatus
  assigned_to: string | null
  deleted_at: string | null
  deleted_by: string | null
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
  // joins
  client?: Client
  itinerary?: Itinerary
  assignee?: User
}

// ─── CRM ──────────────────────────────────────────────────────
export interface Client {
  id: string
  tenant_id: string
  full_name: string
  email: string | null
  phone: string | null
  whatsapp: string | null
  nationality: string | null
  passport_no: string | null
  date_of_birth: string | null
  address: string | null
  notes: string | null
  lead_score: number
  source: string | null
  assigned_to: string | null
  deleted_at: string | null
  deleted_by: string | null
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
  // joins
  assignee?: User
}

export interface ClientInteraction {
  id: string
  tenant_id: string
  client_id: string
  type: string
  summary: string
  outcome: string | null
  next_action: string | null
  next_action_at: string | null
  created_by: string
  created_at: string
}

// ─── INVOICING ────────────────────────────────────────────────
export interface Invoice {
  id: string
  tenant_id: string
  reference: string
  booking_id: string | null
  client_id: string | null
  subtotal: number
  tax_rate: number
  tax_amount: number
  discount: number
  total: number
  currency: string
  status: PaymentStatus
  due_date: string | null
  notes: string | null
  pdf_url: string | null
  deleted_at: string | null
  deleted_by: string | null
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
  // joins
  items?: InvoiceItem[]
  client?: Client
  booking?: Booking
}

export interface InvoiceItem {
  id: string
  tenant_id: string
  invoice_id: string
  description: string
  quantity: number
  unit_price: number
  total: number
  created_at: string
}

export interface Payment {
  id: string
  tenant_id: string
  invoice_id: string | null
  booking_id: string | null
  amount: number
  currency: string
  method: PaymentMethod
  status: PaymentStatus
  reference: string | null
  mpesa_receipt: string | null
  stripe_payment_intent: string | null
  paid_at: string | null
  notes: string | null
  created_by: string
  created_at: string
  updated_at: string
}

// ─── VEHICLES & GUIDES ────────────────────────────────────────
export interface Vehicle {
  id: string
  tenant_id: string
  name: string
  plate: string | null
  type: string
  capacity: number
  daily_rate: number | null
  currency: string
  status: VehicleStatus
  notes: string | null
  deleted_at: string | null
  deleted_by: string | null
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
}

export interface Guide {
  id: string
  tenant_id: string
  full_name: string
  phone: string | null
  email: string | null
  languages: string[] | null
  specialisations: string[] | null
  daily_rate: number | null
  currency: string
  status: GuideStatus
  notes: string | null
  deleted_at: string | null
  deleted_by: string | null
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
}

// ─── HOTELS & COSTING ─────────────────────────────────────────
export interface Hotel {
  id: string
  tenant_id: string | null
  name: string
  destination: string
  county: string | null
  country: string
  category: number | null
  amenities: string[] | null
  contact_phone: string | null
  contact_email: string | null
  notes: string | null
  deleted_at: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  // joins
  rates?: HotelRate[]
}

export interface HotelRate {
  id: string
  hotel_id: string
  tenant_id: string | null
  season: SeasonType
  valid_from: string
  valid_to: string
  single_rate: number
  double_rate: number
  triple_rate: number
  rate_includes: string | null
  currency: string
  is_per_person: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface RoomAllocation {
  id: string
  costing_sheet_id: string
  tenant_id: string
  hotel_id: string
  hotel_rate_id: string
  night_date: string
  room_type: RoomType
  quantity: number
  rate_per_room: number
  pax_in_room: number
  total: number
  created_at: string
  // joins
  hotel?: Hotel
  rate?: HotelRate
}

export interface CostingLineItem {
  id: string
  costing_sheet_id: string
  tenant_id: string
  category: string
  description: string
  hotel_id: string | null
  hotel_rate_id: string | null
  unit_cost: number
  quantity: number
  unit: string | null
  total: number
  sort_order: number
  created_at: string
}

export interface CostingSheet {
  id: string
  tenant_id: string
  itinerary_id: string | null
  booking_id: string | null
  title: string
  tier: CostingTier
  pax_adults: number
  pax_children: number
  subtotal: number
  markup_pct: number
  markup_amount: number
  total: number
  per_person: number
  currency: string
  valid_from: string | null
  valid_to: string | null
  notes: string | null
  is_selected: boolean
  deleted_at: string | null
  deleted_by: string | null
  created_by: string
  updated_by: string | null
  created_at: string
  updated_at: string
  // joins
  line_items?: CostingLineItem[]
  room_allocations?: RoomAllocation[]
}

// ─── FLYER ────────────────────────────────────────────────────
export interface FlyerRender {
  id: string
  tenant_id: string
  itinerary_id: string | null
  costing_sheet_id: string | null
  format: FlyerFormat
  template_name: string
  storage_url: string | null
  status: string
  error: string | null
  rendered_at: string | null
  created_by: string
  created_at: string
}

// ─── AUDIT & MONITORING ───────────────────────────────────────
export interface AuditLog {
  id: number
  tenant_id: string | null
  user_id: string | null
  user_role: UserRole | null
  user_email: string | null
  action: AuditAction
  table_name: string
  record_id: string | null
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  diff: Record<string, unknown> | null
  ip_address: string | null
  user_agent: string | null
  session_id: string | null
  created_at: string
  // joins
  user?: User
}

export interface DataFlag {
  id: string
  tenant_id: string
  user_id: string
  table_name: string
  record_id: string
  flag_type: FlagType
  details: Record<string, unknown>
  status: FlagStatus
  reviewed_by: string | null
  reviewed_at: string | null
  review_note: string | null
  created_at: string
  updated_at: string
  // joins
  user?: User
}

export interface ErrorLog {
  id: number
  tenant_id: string | null
  user_id: string | null
  user_role: UserRole | null
  user_email: string | null
  tenant_name: string | null
  severity: SeverityLevel
  message: string
  stack_trace: string | null
  route: string | null
  method: string | null
  request_body: Record<string, unknown> | null
  response_status: number | null
  duration_ms: number | null
  ip_address: string | null
  user_agent: string | null
  browser: string | null
  sentry_id: string | null
  extra: Record<string, unknown>
  status: string
  resolved_by: string | null
  resolved_at: string | null
  alerted_via: string[] | null
  created_at: string
}

// ─── JWT PAYLOAD ──────────────────────────────────────────────
export interface JWTPayload {
  sub: string           // Supabase auth user id
  user_id: string       // SafariSaaS user id
  tenant_id: string
  tenant_slug: string
  user_role: UserRole
  email: string
  plan_tier: PlanTier
  plan_type: PlanType
  iat: number
  exp: number
}

// ─── API RESPONSE HELPERS ─────────────────────────────────────
export interface ApiSuccess<T = unknown> {
  success: true
  data: T
  meta?: {
    total?: number
    page?: number
    per_page?: number
  }
}

export interface ApiError {
  success: false
  error: {
    code: string
    message: string
    details?: unknown
  }
}

export type ApiResponse<T = unknown> = ApiSuccess<T> | ApiError

// ─── PLATFORM HEALTH (owner dashboard) ───────────────────────
export interface PlatformHealth {
  tenant_id: string
  tenant_name: string
  plan_tier: PlanTier
  plan_type: PlanType
  seats_used: number
  seat_limit: number | null
  is_active: boolean
  is_suspended: boolean
  active_users: number
  total_bookings: number
  open_errors: number
  last_activity_at: string | null
  created_at: string
}

export interface IdleUser {
  id: string
  tenant_id: string
  full_name: string
  role: UserRole
  email: string
  logged_in_at: string
  last_heartbeat_at: string
  idle_minutes: number
  idle_status: 'active' | 'yellow' | 'red'
}
