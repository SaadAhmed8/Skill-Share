# Skill-Share Supabase Edge Functions

## Functions
- `send-status-notification`: Verifies the caller's JWT, writes a notification row into `public.notifications`, and optionally dispatches an email when `RESEND_API_KEY` is configured as a Supabase secret.

## Deploy via Supabase CLI
```bash
supabase login
supabase link --project-ref <your-project-ref>
supabase secrets set RESEND_API_KEY=<optional-resend-key>
supabase functions deploy send-status-notification
```
