<p align="center">
  <img src="docs/media/banner.webp" width="100%" alt="AURA Voice Studio. Every conversation, intelligently handled. The live call screen is shown on the right.">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React_19-TypeScript-7167e8?style=flat-square&logo=react&logoColor=white" alt="React 19 and TypeScript">
  <img src="https://img.shields.io/badge/FastAPI-Python_3.13-1b7053?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI and Python 3.13">
  <img src="https://img.shields.io/badge/Model-moss%2Ffastlane--1-5449c9?style=flat-square" alt="Model: moss/fastlane-1">
  <img src="https://img.shields.io/badge/Speaks-English_%C2%B7_Hindi_%C2%B7_Hinglish-2b5a99?style=flat-square" alt="Speaks English, Hindi and Hinglish">
</p>

<p align="center">
  <a href="#see-it-work"><b>See it work</b></a> &nbsp;·&nbsp;
  <a href="#inside-the-studio"><b>Studio</b></a> &nbsp;·&nbsp;
  <a href="#how-it-works"><b>How it works</b></a> &nbsp;·&nbsp;
  <a href="#status"><b>Status</b></a> &nbsp;·&nbsp;
  <a href="#quick-start"><b>Quick start</b></a> &nbsp;·&nbsp;
  <a href="docs/ARCHITECTURE.md"><b>Architecture</b></a>
</p>

**AURA lets a business build, test, run and measure a voice agent that solves the customer's problem instead of only talking about it.** The flagship agent, AURA Care, supports a fictional online store: it tracks orders, checks who is calling, cancels eligible orders, reports refunds, answers from a knowledge base, and opens tickets for people.

"Where is my order?" and "please cancel it" fill support lines. Customers in India ask in a mix of Hindi and English, and most voice bots answer slowly, talk over people, or claim to have done things they did not do. AURA streams every stage, stops when the customer speaks, and lets only the backend change an order.

Built for the Voice AI track of the Moss Inference Hackathon 2027.

## See it work

<p align="center">
  <img src="docs/media/demo.webp" width="860" alt="A recorded call. The customer asks about a late order in Hinglish, gives the order ID, asks to cancel, confirms the phone digits, and says yes. Only then does the agent cancel the order.">
</p>

<p align="center"><sub>A real screen recording at 2.5× speed. Chrome's speech recognition hears a generated voice. The replies come from the built-in <b>offline demo</b>, not from Moss.</sub></p>

| | What happens in this call |
|---|---|
| **Understands the mix** | *"Mera order abhi tak deliver nahi hua hai, please check kar sakte ho?"* The agent answers in the language it was spoken to |
| **Uses real records** | The order status comes from the database, never from the model's imagination |
| **Checks before acting** | It asks for the last four digits of the phone number, then checks that the order can still be cancelled |
| **Waits for a yes** | The cancellation is held on the server until the customer clearly agrees |
| **Reports what happened** | The reference it reads out was created by the database, after the order was read again |

## Inside the studio

<table>
  <tr>
    <td width="50%"><img src="docs/media/flows.webp" alt="Flow Builder with the support workflow"><br><b>Flow Builder</b><br>Draw what the agent does. A path that reaches a cancellation without a confirmation step cannot be saved.</td>
    <td width="50%"><img src="docs/media/studio.webp" alt="Agent Studio with the settings of AURA Care"><br><b>Agent Studio</b><br>Personality, languages, voice, tools and guardrails, with version history and restore.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/media/conversation.webp" alt="A saved conversation with its timeline"><br><b>Conversations</b><br>Every call keeps its transcript, its actions and a timeline in milliseconds.</td>
    <td width="50%"><img src="docs/media/orders.webp" alt="The demo orders"><br><b>Orders</b><br>The database the agent reads and changes. All customers and orders are invented.</td>
  </tr>
</table>

Also included: a support queue for tickets and callbacks, a searchable knowledge base, analytics, provider checks, and a second demo business (a spa that takes bookings) on the same platform.

## How it works

```mermaid
flowchart LR
  C([Customer]) -- voice --> V[Voice detection<br/>in the browser]
  V --> S[Speech to text]
  S --> T{Finished<br/>speaking?}
  T -- yes --> M[moss/fastlane-1]
  M -- asks for a tool --> G{Workflow gate}
  G -- allowed --> D[(Orders, tickets,<br/>knowledge)]
  G -- held or refused --> M
  D -- result --> M
  M -- sentence by sentence --> A[Text to speech]
  A -- audio --> C
  V -. customer interrupts:<br/>pause, then stop .-> A

  classDef core fill:#6358dd,stroke:#5449c9,color:#ffffff
  classDef gate fill:#fff0d5,stroke:#e6a23c,color:#5c3a00
  classDef step fill:#f0eefd,stroke:#a99df8,color:#202033
  class M core
  class G,T gate
  class C,V,S,D,A step
```

The rule that matters most is in the workflow gate: the model can ask to cancel an order at any time, but the backend runs it only after the customer has been verified, the order has been found eligible, and the customer has given a clear yes. The model cannot use an order ID or digits that the customer did not say. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The API is described in [docs/API.md](docs/API.md), and interactively at http://localhost:8000/docs.

**Interrupting takes two steps.** The agent pauses about 100 ms after the customer begins to speak. If it hears words that ask for the floor, the reply is dropped and the model is told what was really heard. After a cough, a television or a "haan, achha", the agent carries on from the same word.

### Measured so far

| Measurement | Result |
|---|---|
| Customer interrupts, agent falls silent | **110 to 140 ms** (3 timed on the current version) |
| End of speech to audible reply, **without any model** | **1.0 s** median, 1.4 s p95 |
| Moss time to first token, 30 prompts | **157 ms** median, 244 ms p95 |

Taken on one Apple M4 laptop with generated voices as the microphone. Method and full table: [docs/BENCHMARK.md](docs/BENCHMARK.md).

## Status

| Part | State |
|---|---|
| Studio, workflow engine, order tools, support queue, knowledge search, conversations, analytics | Working and tested |
| Voice loop: microphone, turn taking, interruption, playback, recording with consent | Tested end to end in Chrome with recorded and generated voices, also with a second voice in the background. **In the first call by a real person, extra sound at the microphone cut replies short. The rule was changed since, and waits for the next real call** |
| Moss Inference | Working. A full order call in Hinglish and English: lookup, identity check, confirmation and cancellation. A Hindi call: lookup, identity check and refund status |
| Sarvam speech to text and voice | Working, used in those calls |
| Deepgram, Cartesia, ElevenLabs | Built from their documentation. Each connection check rejects a bad key at the real service. **Not yet run with valid keys** |
| Phone calls, live call transfer, Shopify, Google Calendar, CRM, webhooks | Not built, and shown that way in the app |

Without Moss keys Live Voice says **Moss is not connected** and does not start a normal call. You can choose the **offline demo** instead: fixed rules write the replies, it is labelled "Offline demo, not AI" for the whole call, and its timings are never counted as Moss timings.

## Quick start

You need Python 3.13 or newer, Node 22 or newer, and Chrome or Edge.

```bash
# Terminal 1: backend on port 8000
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
cp .env.example .env        # then add your keys
.venv/bin/uvicorn app.main:app --port 8000

# Terminal 2: frontend on port 5173
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173. The first start creates the database and two demo workspaces. Switch between them at the top of the sidebar:

- **Nivara Commerce**: eight orders in different states, store policies, and AURA Care with its workflow.
- **Nivara Wellness**: a spa with services, open slots and an appointment agent. It shows that the same platform runs a different business.

All names, orders and policies are invented. An older AURA database is upgraded in place on the first start.

To run everything from one process, run `npm run build` in `frontend`, then start (or restart) the backend and open http://localhost:8000.

## Configure Moss

1. Create a project in the Moss Portal and copy its ID and key.
2. Put them in `backend/.env`:

   ```
   MOSS_PROJECT_ID=...
   MOSS_PROJECT_KEY=...
   ```
3. Press **Check connection** on the Live Voice page. No restart is needed. It reads `backend/.env` again and sends one very small real inference request. Moss lists its models to anyone, so AURA does not accept that list as proof.

`MOSS_MODEL` defaults to `moss/fastlane-1` and `MOSS_BASE_URL` to `https://inference.moss.dev/v1`.

<details>
<summary><b>Configure speech providers</b></summary>
<br>

One Sarvam key covers both directions and is the suggested choice for Hinglish. Set any of these in `backend/.env`, press **Load keys** on the Integrations page, and use **Test connection**.

| Variable | Speech to text | Text to speech |
|---|---|---|
| `SARVAM_API_KEY` | Saaras | Bulbul |
| `DEEPGRAM_API_KEY` | Nova-3 | |
| `CARTESIA_API_KEY` | | Sonic |
| `ELEVENLABS_API_KEY` | | Flash |

`STT_PROVIDER` and `TTS_PROVIDER` default to `auto`: the first provider with a key is used. Without one, the browser recognizes speech, and the reply is spoken by a macOS voice rendered on the server (on a Mac) or by the browser. Browser speech needs no key, but Chrome sends the audio to Google for recognition, and voice quality depends on the device.

All keys stay in the backend. The frontend never receives them.

</details>

<details>
<summary><b>Other settings</b></summary>
<br>

| Variable | Purpose |
|---|---|
| `APP_ACCESS_TOKEN` | Shared password for the workspace. **Set it on any public deployment** |
| `CORS_ORIGINS` | Allowed frontend addresses, separated by commas |
| `DATABASE_URL` | Defaults to SQLite in `backend/aura.db` |
| `TIMEZONE` | Defaults to `Asia/Kolkata` |
| `TRANSCRIPT_RETENTION_DAYS` | Defaults to 30. `0` keeps conversations until you delete them |

</details>

## Try the live agent

1. Open **Live Voice** and press **Start call**. Allow the microphone. Headphones help in a noisy room but are not required.
2. Say these lines, one at a time:
   - "Hello, mera order abhi tak deliver nahi hua. Can you check?"
   - "ORD one zero zero four."
   - "Actually, mujhe order cancel karna hai."
   - "Three two one zero." These are the last four digits of the phone number on the order.
   - While the agent is explaining the refund, interrupt it: "Yes, please."
3. The agent cancels the order only after the identity check, the eligibility check and the yes. It then reads the order again and gives the reference the database created.
4. Open **Orders** to see the change. Press **End** and open the saved conversation to see the transcript, the timeline and every action.
5. **Reset demo orders** on the Orders page puts everything back for the next try.

If you interrupt before you have heard the question, AURA may ask again. Other orders to try: ORD-1001 (shipped), ORD-1002 (out for delivery), ORD-1006 (return, digits 6789) and ORD-1008 (refund, digits 8901).

No microphone? Press **Type instead**. It uses the same engine, workflow and tools. The timed recording plan is in [docs/DEMO.md](docs/DEMO.md).

## Why Moss

The model sits between two other streaming services, so on every turn the customer waits for its first token. AURA uses Moss for that step and is built around it:

- **Streaming.** The first complete sentence goes to speech while the rest is still being generated.
- **Tool calling.** The model picks from the business tools the workflow allows. The backend decides whether each call may run.
- **Prompt caching.** Instructions, tools and history stay fixed in order, and live workflow state goes last, so the reusable prefix is as long as possible. Cached token counts are shown.
- **Cancellation.** An interruption closes the stream, which stops generation.
- **Evidence.** Every call stores the Moss request ID, time to first token, tokens and status, shown on the call screen and in the saved conversation.

<details>
<summary><b>Measure Moss latency with your key</b></summary>
<br>

The results are in [docs/BENCHMARK.md](docs/BENCHMARK.md). To measure with your own key:

```bash
cd backend
.venv/bin/python -m app.services.benchmark --n 30
```

You can also press **Run 30 prompts** on the **Analytics** page. The command saves raw samples and a summary in `backend/benchmark-results/`.

The clock starts just before the request is sent and stops at the first text token, so network time and retries are included. The Moss reply cache is off. Two warm-up requests are not scored. Speech and tools are excluded, and appear separately in Analytics. Report p50 and p95 together with where you ran it: distance to the Moss region matters.

</details>

## Project layout

```
backend/app/api         REST routes and the voice WebSocket
backend/app/services    Moss client, orchestrator, workflow, tools, knowledge, benchmark
backend/app/providers   Speech adapters
backend/tests           Backend tests
frontend/src            React studio
docs                    PRD, architecture, API, deployment, benchmark, demo script, checklist
```

More detail: [architecture](docs/ARCHITECTURE.md), [API](docs/API.md) (interactive at http://localhost:8000/docs), [deployment](docs/DEPLOY.md), [demo script](docs/DEMO.md).

## Tests

```bash
cd backend && .venv/bin/pytest          # 202 tests
cd frontend && npm test                 # 19 tests
cd frontend && npm run build            # type check and production build
```

Tests never contact real providers, even when `backend/.env` has keys.

## Deploy

One process serves the API, the voice socket and the built frontend. It needs HTTPS, WebSockets, one worker and a persistent disk. Steps are in [docs/DEPLOY.md](docs/DEPLOY.md). It has been run locally only, not on a hosting provider.

## Privacy and security

- Audio is recorded only when **Record this call** is switched on for that call. It is off by default.
- Transcripts are saved so conversations can be reviewed. They are deleted after 30 days by default, or at any time from the app.
- Phone digits used for verification, phone numbers and card numbers are removed from saved transcripts, tool logs and tickets.
- Requests are limited per client and per minute, with a lower limit for anything that spends provider credit.
- Audio and text go to whichever speech and model providers you configure.
- Uploaded documents are treated as reference data. Even if text in one persuades the model to try something, the workflow gate still applies.
- Keys are read from the environment and are never logged.

## When something fails

| Failure | What happens |
|---|---|
| Moss error or timeout | The reason and a Retry button are shown. The call stays open, and the offline rules never take over silently |
| Speech to text drops | It reconnects a few times. Typing still works |
| Text to speech fails | The next voice takes over from that sentence: macOS voice, then browser voice |
| Network drops | The browser can rejoin the same call for 45 seconds |

## Known limitations

- Deepgram, Cartesia and ElevenLabs have not been run with real keys.
- A television that is on before the customer first speaks can add a few words to their first sentence. After that, the loudest voice counts as the customer's.
- Browser speech recognition listens for one language at a time: "English and Hinglish" or "Hindi", which can be changed during the call. It writes Hinglish in Latin letters and makes more mistakes than a provider built for mixed speech. Sarvam or Deepgram detect the language themselves.
- Another person talking near the microphone counts as the customer. AURA does not recognize who is speaking.
- The basic macOS voices are understandable, not natural. Hindi and English are read by two different voices. For a natural voice add a Sarvam, ElevenLabs or Cartesia key.
- The browser's own voice, used only when the server has none, can be interrupted with the button or Esc, not by speaking: echo cancellation cannot remove it from the microphone.
- Human handoff adds a request to the support queue. It does not transfer a call.
- Anyone who knows an order ID can hear its delivery status. Cancelling, returns and refunds need the phone digits. A real store may want a stronger check.
- When the browser's own voice speaks, the orb follows its word events, because browsers do not expose that audio. With a voice provider it follows the actual sound.
- There is one access token for the whole installation, with no user accounts or roles. Workspaces separate data on screen, not between people.
- Conversation summaries are built from recorded actions, not written by a model.
- Knowledge search matches words, not meaning. Scanned PDFs are not supported.
- SQLite is the only database tested. The models avoid SQLite-only features, but Postgres has not been run, and upgrades only add missing columns.
