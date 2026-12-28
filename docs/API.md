# API

Interactive documentation with full request and response schemas is at http://localhost:8000/docs while the backend is running.

When `APP_ACCESS_TOKEN` is set, every `/api` request needs an `X-Aura-Token` header. `X-Aura-Workspace` chooses the business by ID; without it, the commerce demo is used. Too many requests return 429. Errors look like `{"detail": "message"}`.


## Workspaces

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/workspaces` | List workspaces and their kind: `commerce` or `appointments` |
| GET | `/api/notifications` | Open queue items and failed calls |

## Agents and workflows

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/agents` | List agents |
| POST | `/api/agents` | Create an agent |
| GET, PUT, DELETE | `/api/agents/{agent_id}` | Read, update or delete one |
| PUT | `/api/agents/{agent_id}/active` | `{"active": true}`. An inactive agent refuses calls |
| GET | `/api/agents/{id}/versions`, `/api/workflows/{id}/versions` | Saved versions and what changed |
| POST | `/api/agents/{id}/versions/{n}/restore`, `/api/workflows/{id}/versions/{n}/restore` | Bring a version back as a new one |
| GET | `/api/models` | Models offered by Moss. Empty without keys |
| GET | `/api/workflow-templates` | Starting points for a new workflow |
| GET | `/api/voices` | Voices from the active text-to-speech provider |
| POST | `/api/voices/preview` | Audio sample of a voice. 409 when no provider is configured |
| GET, POST | `/api/workflows` | List or create workflows |
| POST | `/api/workflows/validate` | Check a definition without saving it |
| GET, PUT, DELETE | `/api/workflows/{workflow_id}` | Read, update or delete one |

## Knowledge

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/knowledge` | List documents and FAQs |
| GET | `/api/knowledge/search?q=` | The passages the agent would receive |
| GET | `/api/knowledge/gaps` | Customer questions with no answer |
| POST | `/api/knowledge/faq` | Add an FAQ |
| PUT | `/api/knowledge/faq/{doc_id}` | Edit an FAQ |
| POST | `/api/knowledge/upload` | Upload a PDF, TXT, MD or CSV file (multipart) |
| DELETE | `/api/knowledge/{doc_id}` | Delete a document |

## Conversations, orders and queue

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/conversations` | List, with a count for each `view` (`all`, `resolved`, `follow_up`, `live`, `failed`). Filters: `view`, `q`, `outcome`, `language`, `agent_id`, `date_from`, `date_to`, `limit`, `offset` |
| GET, DELETE | `/api/conversations/{conv_id}` | Transcript, events, tools, timings, summary and linked order. Or delete it with its recording |
| GET | `/api/conversations/{conv_id}/export` | Plain-text transcript |
| GET, POST | `/api/conversations/{conv_id}/recording` | Play or store audio. Refused without recorded consent |
| GET | `/api/bookings` | Bookings |
| GET | `/api/orders` | Orders with returns and refunds. Phone numbers are masked |
| POST | `/api/orders/reset` | Restore the sample orders. Demo store only |
| GET | `/api/queue` | Tickets, handoffs and callbacks |
| PUT | `/api/queue/{kind}/{id}` | `{"status": "resolved"}` or `open` |
| GET | `/api/services` | Services, durations and prices |

## Measurement

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/analytics?days=14` | Totals and latency from stored sessions (1 to 90 days) |
| GET | `/api/benchmarks` | Past Moss benchmark runs |
| POST | `/api/benchmarks` | Start a run: `{"n": 30}`, from 5 to 100. 409 without Moss keys |

## Setup

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/integrations` | What is configured. Never returns a key |
| POST | `/api/integrations/{provider}/check` | Test a provider for real: `moss`, `sarvam_stt`, `deepgram`, `sarvam_tts`, `cartesia`, `elevenlabs` |
| GET | `/api/settings` | Workspace settings |
| PUT | `/api/settings/business` | Update the business name and description |
| DELETE | `/api/settings/conversations` | Delete all conversations |
| GET | `/health` | Liveness |

## Voice WebSocket: `/ws/voice`

The first message must be `start`, within 10 seconds.

```json
{"type": "start", "agent_id": "...", "channel": "voice", "consent": false, "demo": false, "access_token": ""}
```

`channel` is `voice`, `text` or `flow_test`. `workflow_id` is optional. `demo: true` asks for the offline rules engine. Without it, and without Moss keys, the call is refused with `moss_not_configured`. To rejoin a dropped call within 45 seconds, send `"resume": {"id": "...", "token": "..."}`, using `conversation_id` and `token` from `ready`.

### Client to server

| Message | Fields | Meaning |
|---|---|---|
| binary | | Microphone audio: PCM 16-bit little-endian, 16 kHz, mono. Silence while only the agent talks. Needed only when `ready.stt` is not `browser` |
| `speech_start` | | The voice detector heard the customer begin |
| `speech_end` | `silence_ms` | ... and stop. The server decides whether the turn is over |
| `hold` | `turn`, `played_ms`, `detect_ms` | A voice-like sound over the agent. Playback is paused, and words now decide |
| `carry_on` | `turn` | No words came, playback goes on |
| `barge_in` | `turn`, `played_ms?` or `heard_text?` | The Stop button, or typing over the agent |
| `stt` | `kind`, `text` | `partial` or `final` text from the browser's recognizer. An empty final answers `stt_finalize` when nothing is left |
| `user_text` | `text` | Typed text |
| `playback` | `turn`, `event`, `audible_ms?` | Playback `started` or `ended` |
| `diag` | `event`, numbers | Written to the server log for troubleshooting. Text is ignored |
| `end`, `ping` | | End the call, or keep it alive |

### Server to client

| Message | Meaning |
|---|---|
| binary | 4-byte little-endian turn number, then PCM 16-bit, 24 kHz, mono |
| `ready` | Conversation ID, resume token, engine and speech providers |
| `state` | `state`, `seq`, `session`, `turn`, `reason`. The states and allowed moves are in `services/call_states.json`. Ignore an event whose `seq` is not newer |
| `stt_finalize` | The customer went quiet: the browser's recognizer should settle its text now |
| `providers` | Speech providers changed during the call, for example after a failure |
| `partial`, `transcript` | Live and final text |
| `delta` | Reply text as it is generated |
| `speak` | A sentence for the browser voice, when no server voice is in use |
| `audio_end` | All audio for the turn has been sent |
| `tool_start`, `tool` | A tool call, and its arguments, result and duration |
| `position` | Current workflow step, path and language |
| `model` | One Moss request: ID, time to first token and tokens |
| `metric` | Turn timings |
| `interrupted` | The turn was cut, with the text that was heard and the time it took |
| `turn_done`, `ended`, `pong` | Turn complete, call saved, reply to `ping` |
| `error` | `code`, `message`, `recoverable`. For a Moss failure also `service: "moss"` and `retry_text` |
