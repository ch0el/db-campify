-- Onboarding tour: remember when each staff member finished or skipped the dashboard tour.
-- Profiles are already readable and writable only by their owner (profile_read / profile_update policies).
alter table public.profiles add column if not exists tour_completed_at timestamptz;
