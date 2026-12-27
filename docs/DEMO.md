# Demo script (4 to 5 minutes)

## Before recording

- [ ] Moss and speech keys are in `backend/.env`, and **Test connection** passes for each on the Integrations page
- [ ] The sidebar says **Moss connected**. If the call shows "Offline demo", stop: that is not a Moss demo
- [ ] A 30-prompt benchmark has finished on the Analytics page
- [ ] **Reset demo orders** pressed on the Orders page, so ORD-1004 can be cancelled again
- [ ] Headphones on, other tabs and notifications closed
- [ ] One full rehearsal, then reset the orders again
- [ ] The recording captures both system audio and your microphone
- [ ] The official hackathon page has been checked for length, format and required content

## Timeline

| Time | Screen | Say or do |
|---|---|---|
| 0:00 | Overview | The problem: "Customers wait on hold to ask where an order is, or to cancel it, and they ask in Hinglish. AURA solves it on the call." |
| 0:30 | Overview, then Agent Studio | Show AURA Care: personality, languages, tools, and the rules the server always enforces |
| 1:15 | Flow Builder | Follow the cancellation path. Delete **Ask confirmation**: AURA explains the problem and switches off Save. Reload to restore it |
| 1:45 | Live Voice | Start the call and run the conversation below |
| 2:30 | Live Voice | Interrupt the agent while it is speaking. Point out that the orb and the voice stop at once |
| 3:00 | Live Voice | The order is cancelled and the agent reads the reference |
| 3:40 | Orders, then the saved conversation | The same reference in the database, then the **Timeline** tab: first token, tool called, audio heard |
| 4:10 | Live Voice trace, then Analytics | Moss request IDs, then time to first token: p50 and p95. Read out the numbers on screen. Say that this is the model only, not the whole voice reply |
| 4:40 | Overview | Close with the points below |

## Conversation

| Customer | What should happen |
|---|---|
| "Hello, mera order abhi tak deliver nahi hua. Can you check?" | The agent asks for the order ID |
| "ORD one zero zero four." | **Look up order** and **Delivery status** run. The agent says it is placed and when it is expected |
| "Actually, mujhe order cancel karna hai." | The agent asks for the last four digits of the phone number |
| "Three two one zero." | The customer is verified and **Cancellation check** runs. **Cancel order** shows "Held until the customer says yes". The agent explains the refund and asks |
| "Yes, please." *(as it finishes the question)* | The order is cancelled, read again, and the agent gives the reference |

To show a clear interruption, talk over the delivery status in the second reply with "Actually, mujhe order cancel karna hai."

The model's wording will vary. The tool calls and the final state of the order should not.

## Closing points

- **Hardest problem:** interruption. The agent has to remember only what the customer heard, and a change of mind has to undo whatever was waiting for a yes.
- **Design choice:** the model talks, and the backend decides. No prompt can skip verification or confirmation.
- **Impact:** the most common support requests end on the call, in the customer's own language, with a record a team can check.
- **Next:** phone numbers, store integrations and live transfer to staff.

## If something goes wrong

- **Microphone or speech fails:** press **Type instead**. The engine, workflow and tools are the same. Say on camera that you are typing.
- **The agent interrupts itself:** use headphones or lower the speaker volume.
- **The order ID is misheard:** say "order ID one zero zero four", or type it during the call.
- **The order is already cancelled:** press **Reset demo orders**.
