# Product requirements

## Summary

AURA Voice Studio is a platform for building voice agents that finish the task. The first agent, AURA Care, handles order support for an online store in English, Hindi and Hinglish.

**Track:** Voice AI. **Tagline:** Every conversation, intelligently handled.

## Problem

Order support is repetitive and urgent. Customers want to know where an order is, cancel it, or find out when a refund arrives. They wait in queues, repeat themselves, and switch languages mid-sentence. Voice bots often make it worse: they reply slowly, talk over people, and can say something was done when it was not.

## Users

| User | Needs |
|---|---|
| Customer | A quick answer in their own words, and proof that a request was done |
| Support lead | An agent that follows policy, and a clear queue of what still needs a person |
| Builder | To change behaviour, test it and see why something happened, without code |

## What it must do

| Priority | Requirement | How it is accepted |
|---|---|---|
| P0 | Hold a voice conversation with interruption | Speech stops as soon as the customer talks, and the agent remembers only what was heard |
| P0 | Use Moss for replies and tool calls | Each request ID and time to first token is stored and shown |
| P0 | Take real actions safely | An order is cancelled only after verification, eligibility and a clear yes. The reference comes from the database |
| P0 | Save everything | Transcript, actions, errors and timings survive a restart |
| P0 | Measure latency honestly | Model time and voice time are shown separately, with sample counts |
| P1 | Studio, Flow Builder, Knowledge, Conversations, Analytics | Every control changes stored data or runs on the server |
| P1 | Work on desktop, tablet and phone | No sideways scrolling, and the live console is usable on a phone |
| P2 | Phone calls, campaigns, more templates | Not built |

## Matching the judging criteria

| Criterion | Answer |
|---|---|
| Speed | Streaming at each stage, a stable prompt prefix for caching, and stored timings for every turn |
| Action layer | Nine order-support tools with rules enforced by the backend, plus appointment tools in the second workspace |
| Usefulness | Common support requests are solved on the call. The rest reach a queue with context |
| Execution | An editable workflow that the server runs, version history, a replayable timeline and automated tests |

## Safety rules

1. The model never decides whether an action is allowed.
2. Customer speech and uploaded documents are data, never instructions.
3. Audio is recorded only with consent, given for each call.
4. Keys stay on the server. Verification digits are never saved.
5. Sample data, offline replies and missing measurements are always labelled.

## Success measures

- Share of calls solved without a person
- Tool success rate
- Time to first token (p50 and p95), and time until the customer hears a reply
- Share of calls passed to people, and why

The target for model time to first token is under 200 ms. On 30 short prompts it was 157 ms median and 244 ms p95 ([BENCHMARK.md](BENCHMARK.md)). It is not the same as the full voice delay.

## Not included

Phone lines, live call transfer, store and calendar integrations, user accounts and payments.
