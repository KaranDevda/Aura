# Moss benchmark report

**Moss status: not measured yet.** No Moss key has been available, so there are no results. Do not quote a Moss latency for this project until the table below is filled in. The voice pipeline around it has been measured, see [Voice pipeline](#voice-pipeline-without-moss).

## Results

| Measure | Value |
|---|---|
| Date and place | |
| Model | |
| Samples (succeeded / failed) | |
| Time to first token, p50 | |
| Time to first token, p95 | |
| Fastest / slowest | |
| Under 200 ms | |

## How to run it

```bash
cd backend
.venv/bin/python -m app.services.benchmark --n 30
```

Or press **Run 30 prompts** on the Analytics page. The command saves every raw sample and a summary in `backend/benchmark-results/`. Copy the numbers from the summary, including failures.

## Method

- **What is timed:** from just before the request is sent to the first text token. This includes the network and any retry.
- **What is not timed:** speech to text, tools, text to speech and playback. Analytics reports those separately.
- **Prompts:** short support questions in English, Hindi and Hinglish, sent one at a time.
- **Warm-up:** two requests that are not scored.
- **Caching:** the Moss reply cache is off, so every reply is generated.
- **Reporting:** every sample counts. Failures are listed, not dropped.

## Voice pipeline, without Moss

Measured on 27 December 2026. **No language model is included**: the offline rules engine wrote the replies in a few milliseconds. With Moss, add its time to first token and the time to write the first sentence.

| Stage, in ms | n | Average | p50 | p95 |
|---|---|---|---|---|
| End of speech to final transcript | 16 | 608 | 522 | 907 |
| End of speech to turn accepted | 16 | 623 | 522 | 907 |
| First sentence to first audio chunk | 16 | 370 | 365 | 439 |
| End of speech to first audible reply, as the app reports it | 16 | 1,066 | 961 | 1,334 |
| The same, measured from the sound itself | 16 | 1,128 | 1,026 | 1,371 |
| Customer interrupts to agent silent, measured from the sound | 18 | 101 | 103 | 150 |

- **Setup:** Apple M4, 16 GB, macOS 15.6.1, Chrome, server and browser on the same machine.
- **Providers:** Chrome speech recognition (a Google network service) and the built-in macOS voice.
- **Speech:** six generated English and Hinglish sentences played into the microphone input. No turn was lost.
- **Interruptions:** 22 attempts at three combinations of voice level and echo, all understood and answered once. In 4 the agent was between two words, so there was no sound to time.
- About 500 ms of every turn is the deliberate pause that tells a finished sentence from a short break. Settings: `TURN_SILENCE_MS`, `TURN_SILENCE_UNSURE_MS`, `TURN_SILENCE_UNFINISHED_MS`.

## Reading the numbers

Time to first token is the model's part of the wait. A customer also waits for speech recognition and for the first audio, so the voice reply takes longer. For the full wait, use **End to end** on the Analytics page, measured in the browser on spoken turns.

Distance to the Moss region matters. Run the benchmark on the machine that will host the demo.
