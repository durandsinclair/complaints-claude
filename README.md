# 📋 The Complaint Registry

A real-time complaint tracking app with session persistence. Listens to conversation, identifies complaints, categorises them, plays a satisfying "ding", and stores everything to Supabase so you can compare grievance patterns over time.

## Features

- **On-device transcription** — Web Speech API (Australian English), no audio leaves your phone
- **AI-powered complaint detection** — Claude analyses each utterance
- **Audible "ding"** for each registered complaint
- **Live charts** — complaints per 15 minutes + category pie chart
- **Supabase persistence** — sessions and complaints saved to a free database
- **Session history** — browse past sessions, view complaint details, compare trends
- **Cross-session trend line** — see how complaint rates change over time
- **Manual entry** fallback for browsers without speech recognition
- **Dismiss button** to remove false positives

## Quick Start

### 1. Set up Supabase (free)

1. Create a project at [supabase.com](https://supabase.com)
2. Go to **SQL Editor → New Query**
3. Paste the contents of `supabase-schema.sql` and run it
4. Copy your **Project URL** and **anon key** from **Settings → API**

### 2. Deploy to Vercel

```bash
cd complaint-registry
npm install
cp .env.example .env
# Edit .env with your keys
npm run dev        # Test locally at http://localhost:5173
vercel             # Deploy
```

Add these environment variables in Vercel dashboard (**Settings → Environment Variables**):

| Variable | Value |
|----------|-------|
| `ANTHROPIC_API_KEY` | Your Anthropic API key |
| `VITE_SUPABASE_URL` | Your Supabase project URL |
| `VITE_SUPABASE_KEY` | Your Supabase anon/public key |

### 3. Use it

- Open in Chrome or Edge (required for speech recognition)
- Press **Start Listening** and position your phone near the target speaker
- Complaints are automatically detected, categorised, dinged, and saved
- Press **End Session** for the full report
- Click **History** to browse past sessions and trends

## Architecture

```
complaint-registry/
├── api/
│   └── analyze.js              # Vercel serverless (Claude API)
├── src/
│   ├── App.jsx                 # Main app with Supabase integration
│   ├── index.css               # Styles
│   └── main.jsx                # Entry point
├── supabase-schema.sql         # Database setup script
├── index.html
├── package.json
├── vercel.json
└── vite.config.js
```

## Database Schema

- **sessions** — id, created_at, ended_at, duration, total complaints, rate
- **complaints** — id, session_id, complaint text, categories[], timestamp

See `supabase-schema.sql` for the full schema including indexes and RLS policies.

## Privacy

All speech-to-text happens **on your device**. Only transcribed text is sent to Claude for classification. Session data is stored in your own Supabase project.
