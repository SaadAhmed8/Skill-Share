# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.

## Supabase setup

Skill Share uses Supabase for authentication and the mentor application & approval workflow. If the environment variables are not set, the app logs a console warning and falls back to offline mock data.

### Environment variables

Create a `.env` file in the project root (already listed in `.gitignore`) and configure the same two secrets in GitHub Actions for deployment:

- `VITE_SUPABASE_URL` — your Supabase project URL
- `VITE_SUPABASE_ANON_KEY` — your Supabase public anon/publishable key (never use the `service_role` key in the browser)

### Tables

- `profiles` — `id` (uuid, PK referencing `auth.users.id`), `full_name` (text), `email` (text), `role` (`'student' | 'mentor' | 'admin'`)
- `mentors` — `id` (uuid, PK referencing `profiles.id` / `auth.users.id`), `year` (int), `department` (text), `gpa` (numeric), `subjects` (`text[]`), `bio` (text), `availability` (`text[]`), `status` (`'pending' | 'approved' | 'rejected'`), `rejection_reason` (text, nullable)

## Production Deployment & SPA Routing (GitHub Pages)

1. In GitHub (**Settings -> Secrets and variables -> Actions**), add repository secrets:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   Never add `SUPABASE_SERVICE_ROLE_KEY` or LLM API keys to GitHub Actions frontend build secrets; store those exclusively in **Supabase Edge Functions -> Secrets**.
2. `.github/workflows/deploy.yml` injects both public `VITE_*` variables during `npm run build`, builds with `base: '/Skill-Share/'` (`vite.config.js`), and copies `dist/index.html` to `dist/404.html` so direct links and page refreshes on `/Skill-Share/mentors`, `/Skill-Share/sessions`, and `/Skill-Share/dashboard` resolve cleanly via React Router (`basename={import.meta.env.BASE_URL}`).
3. Run tests and the Help RAG evaluation locally before releasing:
   ```bash
   npm test
   npm run eval:rag
   npm run build
   ```


