# Implementation checklist

`[x]` built and tested. `[~]` built, but not yet proven against the real service. `[ ]` not built or not done.

## Core
- [x] Order tools: lookup, delivery, eligibility, cancel, return, refund, knowledge, ticket, handoff
- [x] Verification, eligibility and confirmation enforced by the backend
- [x] Workflow engine, validation and test runs, with 16 kinds of step
- [x] Turn taking, interruption, echo protection, playback, reconnecting, and recording with consent: tested in Chrome with real speech recognition and recorded or generated voices as the microphone
- [x] English, Hindi and Hinglish understanding in the workflow layer
- [x] Moss streaming, tool calls, cancellation and usage: run with a real key. Retries only against a simulated server
- [x] Sarvam speech to text and voice: run with a real key
- [~] Deepgram, Cartesia and ElevenLabs adapters: need keys
- [~] Live conversation with a real person, microphone and loudspeakers in one room

## Studio
- [x] Overview, Agents, Agent Studio, Flow Builder, AURA Live, Knowledge, Conversations, Support Queue, Orders, Bookings, Analytics, Integrations, Settings
- [x] Workspaces, version history and restore, workflow templates, agent duplication and activation
- [x] Conversation timeline and summary, analytics export, provider checks with last result
- [x] Search and commands, keyboard shortcuts, notifications
- [x] Desktop, tablet and phone layouts, reduced motion
- [x] Orb driven by microphone and playback sound
- [ ] Voice comparison side by side, phone calls, live transfer, store integrations, user accounts

## Before submitting
- [x] Add `MOSS_PROJECT_ID` and `MOSS_PROJECT_KEY`, and pass the connection test
- [~] Add a speech key (`SARVAM_API_KEY` added) and hold a real call: still needs a call by a person on the current interruption rule
- [x] Run the 30-prompt benchmark and fill in [BENCHMARK.md](BENCHMARK.md)
- [ ] Deploy over HTTPS with `APP_ACCESS_TOKEN` set, using [DEPLOY.md](DEPLOY.md)
- [x] Publish the repository. Check first that no `.env` or database is included
- [ ] Record the demo using [DEMO.md](DEMO.md)
- [ ] Add the demo and deployment links to the README
- [ ] Confirm the rules, the Indore portal deadline and the finale date on HiDevs. The brief sets 19 January 2027 as the internal deadline and 24 January as the finale
