-- BladeBook foundation: extensions and shared enum types.
-- Conventions: money is integer paise, timestamps are timestamptz (UTC).

create schema if not exists extensions;

create extension if not exists btree_gist with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- People
create type public.staff_role as enum ('owner', 'receptionist', 'barber');
create type public.consent_type as enum (
  'booking_messages',
  'marketing_messages',
  'whatsapp',
  'sms',
  'email',
  'data_processing'
);

-- Booking
create type public.appointment_status as enum (
  'held',
  'confirmed',
  'checked_in',
  'in_service',
  'completed',
  'expired',
  'cancelled',
  'no_show'
);
create type public.appointment_source as enum ('online', 'phone', 'walk_in', 'admin');
create type public.waitlist_status as enum ('waiting', 'offered', 'claimed', 'expired', 'cancelled');
create type public.walkin_status as enum ('waiting', 'called', 'in_service', 'completed', 'cancelled', 'no_show');

-- Money
create type public.payment_status as enum (
  'created',
  'pending',
  'authorized',
  'captured',
  'failed',
  'refunded',
  'partially_refunded',
  'cancelled'
);
create type public.refund_status as enum ('pending', 'processed', 'failed');
create type public.payment_method as enum ('razorpay', 'cash', 'upi', 'card', 'other');
create type public.payment_purpose as enum ('deposit', 'full', 'balance', 'product', 'other');
create type public.discount_type as enum ('percent', 'fixed');
create type public.loyalty_entry_kind as enum ('earn', 'redeem', 'adjust', 'expire');
create type public.referral_status as enum ('pending', 'qualified', 'rewarded', 'expired');

-- Automation
create type public.message_channel as enum ('whatsapp', 'sms', 'email');
create type public.outbox_status as enum ('pending', 'processing', 'sent', 'failed', 'cancelled', 'skipped');
create type public.webhook_provider as enum ('razorpay', 'whatsapp');
create type public.webhook_status as enum ('received', 'processed', 'failed', 'ignored');

-- Operations
create type public.stock_movement_reason as enum ('purchase', 'sale', 'adjustment', 'damage', 'return');
