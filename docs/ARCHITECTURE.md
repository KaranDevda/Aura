# Architecture

```mermaid
flowchart LR
  subgraph Browser
    Mic[Microphone] --> VAD[Voice detector]
    Orb[Orb, transcript, trace]
    Play[Playback]
  end
  subgraph Backend[FastAPI]
    VS[Voice session]
    OR[Orchestrator]
    WF[Workflow gate]
    TL[Business tools]
    KB[Knowledge search]
    DB[(SQLite)]
  end
  Mic -- PCM 16 kHz --> VS
  VAD -- barge-in --> VS
  VS <-- audio, text --> STT[Speech to text]
  VS --> OR
  OR <-- stream, tool calls --> Moss[moss/fastlane-1]
  OR --> WF --> TL --> DB
  OR --> KB --> DB
  OR -- sentences --> VS
  VS <-- text, audio --> TTS[Text to speech]
  VS -- PCM 24 kHz --> Play
  VS -- events --> Orb
```

## One turn of a call

1. The browser captures the microphone with echo cancellation. A small neural network (Silero VAD v6, running in the browser) scores every 32 ms of sound for speech.
2. Speech goes to the recognizer: a provider behind the server, or the browser's own. Partial text is for the screen only.
3. When the customer goes quiet, `services/turn_taking.py` decides whether they have finished: 500 ms after a finished sentence, 850 ms if it may go on, 1,400 ms if it clearly is not finished ("mera order…"). Pieces around a pause become one turn.
4. The orchestrator updates the workflow state from the transcript. For a question, it searches the knowledge base before calling the model, which saves a round trip.
5. It calls Moss with streaming on. Text is cut into sentences, and each goes to text-to-speech as soon as it is complete.
6. If the model asks for a tool, the workflow gate decides whether it may run. The result goes back to Moss, and the loop continues for a fixed maximum number of rounds. The last round has no tools, so the customer always hears an answer.
7. Audio frames carry their turn number, so the browser can drop audio from a turn that was interrupted.

Main files: `services/voice_session.py` (transport and audio), `services/call_state.py` (states), `services/turn_taking.py`, `services/orchestrator.py` (the turn), `services/moss_client.py`, `services/workflow.py`, `services/tools.py`.

## Call states

The server owns the state while a call is connected. `services/call_states.json` lists every state and allowed move, and a test checks that the browser uses the same table. Every change carries the call ID, turn number and a rising sequence number, so late, repeated or impossible events change nothing. The browser reports what it hears and plays. It only sets states the server cannot see: asking for the microphone, connecting, reconnecting and a lost connection.

Every move is logged with its reason, for example `state session=… seq=4 turn=1 listening->speech_detected reason=voice_detected`.

## Workflow engine

A workflow is a graph stored as JSON and edited in Flow Builder. The runtime keeps no "current step" pointer. Each time, it walks the graph from Start against what is known: intent, order, verification, eligibility and confirmation. When a customer changes their mind, the changed detail clears what depended on it, and the position moves back by itself. A second order starts unverified.

A workflow cannot be saved if any path reaches:

- a cancellation, booking or reschedule without a confirmation step
- a cancellation, return or refund lookup without checking the customer's phone digits
- a cancellation without an eligibility check
- a booking or reschedule without an availability check
- a dead end

Agents and workflows keep every saved version. Restoring one creates a new version, so history is never lost.

## Who decides

The model talks. `Runtime.authorize` in the backend decides, and it checks every tool call.

| Rule | Enforced by |
|---|---|
| The model may only use an order ID or digits the customer said | Compared with the customer's own words |
| Cancelling, returns and refunds need verification | Last four digits of the phone on that order. Three wrong attempts lock it for the call |
| Only eligible orders can be cancelled | Eligibility is read from the database, and checked again inside the write |
| Nothing changes without a clear yes | The first `cancel_order` call only stages it. The backend reads the customer's next words. "Yes, but..." is not a yes |
| The customer hears what really happened | After the write, the backend reads the order again before the agent speaks |
| The reference is real | Created by the database layer, never by the model |

Bookings follow the same staging and confirmation, with a unique index and an idempotency key against double booking.

## Interruption

Interrupting takes two steps. A voice-like sound over the agent only **pauses** it, about 100 ms after it began (`hold`). The recognizer then listens, and the server stops the reply when it hears **words that ask for the floor**: "ruko", "wait", or any two words that are more than "haan, achha". If a yes-or-no question is open, a plain "haan" counts too. Without such words the agent carries on from the same word (`carry_on`), after two seconds at the latest.

A television or another person does not take part: `NearVoice` treats the loudest voice at the microphone as the customer's and ignores voices about 17 dB quieter. In a noisy room the voice detector may never hear silence, so a turn also ends when no new words have arrived for a while.

Three things keep the agent from interrupting itself:

- All server-side voices play through the page, so the browser's echo cancellation can remove them. A browser voice (`speechSynthesis`) bypasses the page and cannot be removed, so speech never interrupts it.
- While only the agent talks, the recognizer receives silence. The last moments are kept, so the first words of a real interruption are not lost.
- `EchoGuard` compares the microphone with the agent's own loudness. After one false alarm it knows how much echo the room returns, and a voice has to be louder than that.

The browser reports how much audio was played. The backend cancels the Moss stream and the speech stream, trims the agent's message to what the customer heard, and keeps that shorter version in the history. The model therefore knows what was actually said.

A tool that has already run is never undone by an interruption. Its result stays in the history.

## The orb

The orb is a WebGL sphere driven by three loudness bands (low, middle, high), read on every frame:

- **Listening:** the microphone signal
- **Speaking:** the audio being played. For the browser's own voice, which cannot be read as audio, the word events it reports
- **Interrupted:** playback has stopped, so the level falls to zero

In silence it only drifts slowly. With reduced motion switched on, the drift stops and the response to sound is small. Browsers without WebGL get a simpler disc driven by the same signal.

## Prompt order

Moss caches the longest unchanged prefix, so content runs from most to least stable: instructions, tools, history, then one short note with live workflow state. AURA turns off the Moss reply cache, retrieval and default system prompt, so timings are real inference and the prompt is entirely its own.

Moss does not support `previous_response_id`, so each request carries the conversation. Requests are retried only before the stream starts, because replaying a started stream could repeat an action.

## Untrusted input

Customer speech and uploaded documents are data. Passages are wrapped in `<knowledge>` tags, and the model is told never to follow instructions inside them. That is only the first layer. The real protection is that the model has no authority: arguments are validated, unknown fields are rejected, and the gate applies whatever the model was persuaded to ask for.

## Failure handling

| Failure | What happens |
|---|---|
| No Moss keys, or keys rejected | Live Voice says so and offers a connection check. The offline rules engine answers only if the person chooses the demo |
| Moss error or timeout | "Moss disconnected" with the reason and a Retry button. The call stays open and no rules answer instead |
| Speech-to-text drops | Reconnects a few times, then typing still works |
| Text-to-speech fails | The next voice takes over from that sentence: macOS voice, then browser voice. The screen shows the change |
| Network drops | The browser reconnects to the same call within 45 seconds |

AURA never switches from Moss to the offline engine during a call, because the call would then no longer be what its label says.

## Latency definitions

| Metric | From | To |
|---|---|---|
| Speech to text | End of speech | Final transcript |
| Turn accepted | End of speech | The pause was long enough to be the end |
| Moss first token | Request sent | First text token |
| First audio | First sentence sent to speech | First audio received |
| End to end | End of speech | Playback starts, speaker delay included |
| Interruption | First frame of speech over the agent | Agent silent |

Every conversation also keeps a timeline of events: customer spoke, transcript ready, model started, first token, tool called and returned, voice started, audio heard, interrupted. Events are held in memory and written when the turn ends, so logging does not slow the reply.

Analytics leaves out sample conversations and workflow tests, shows blanks rather than zeros when there is no data, and keeps offline timings apart from Moss timings.

## Data model

Defined in `app/models.py`. Every business is a workspace, and each list in the API is limited to one.

| Group | Tables |
|---|---|
| Build | businesses, agents, workflows, versions, documents, chunks |
| Commerce | orders, return requests, refunds, tickets |
| Appointments | services, slots, bookings |
| Shared queue | callbacks (also used for handoffs) |
| Conversations | conversations, messages, events, tool runs, model calls, turn metrics |
| Measurement | benchmark runs |
