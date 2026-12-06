# Opening Slide
## Header
Face approval for agent actions
## Title
The agent waits for your face, and the face check is bound to the call
## Lead
A scripted PingAir assistant runs reads straight away. A large refund, a miles transfer or an email change is held until you approve it with a PingOne Recognize face check. The signed result is checked against that one call before it runs. Everything in this walk-through is simulated.
## Column A: A face match alone
- Proves someone was at the camera.
- Says nothing about which call they meant.
## Column B: A face approval in this lab
- Signs the held call, the person, the agent and a one-use nonce.
- Checked by the lab's server before the call runs.
## Verdict
A face approves one call, for one person, once.

---
# Step: chat_intro
## Title
Ask the assistant
## Text
Pick a prompt or type a known request. This is a scripted agent, not an LLM: unknown text gets a question and makes no call.
---
# Step: signin_prompt
## Title
Sign in first
## Text
The face approval is tied to the person who is signed in. In Mock you sign in as Emma Hartley, simulated. In Real this is a PingOne sign-in.
---
# Step: read_prompt
## Title
A read goes straight through
## Text
Ask for the itinerary. Reading needs no approval under the lab's rules.
---
# Step: read_result
## Title
Allowed, no face needed
## Text
The lab gateway allowed the read and the mock tool answered. Select any step to see its exact request and response.
---
# Step: hold_prompt
## Title
Now a refund over $200
## Text
Ask for a $480 refund. The lab's rule holds any refund over $200 for a face approval.
---
# Step: hold_result
## Title
The call is held
## Text
The gateway answers that this call needs a face approval. Nothing runs until you approve, deny or the five minutes run out.
---
# Step: misuse_prompt
## Title
Try to change the call
## Text
Here the agent presents your approval with a $1,480 refund instead of $480. The approval was signed for $480.
---
# Step: misuse_result
## Title
Refused on the call details
## Text
The signature is valid, but the signed amount does not match the call presented now, so the check refuses it. The call stays held and nothing is spent.
---
# Step: approve_prompt
## Title
Approve with your face
## Text
In Mock two buttons stand in for the camera. Press Face matches: the simulated Recognize key signs the transaction the lab issued for this hold.
---
# Step: approve_result
## Title
Checked, then run once
## Text
The lab's server checked the signature, the person, the call, the agent, the nonce and the time, then ran the refund once. The same approval cannot run another call.
---
# Step: how_intro
## Title
What the check looks at, in order
## Text
These are the steps the lab's server runs on every face approval, in Mock and in Real. The Privilege gateway does not run this check today.
---
# Closing Slide
## Header
Face approval for agent actions
## Title
Bound to the call, not just the face
## Lead
In Real, PingOne sign-in and the Recognize face check are real and the lab's server verifies the signed result. The agent, the policy and the tools stay simulated.
## Column A: Real in this lab
- PingOne pi.flow sign-in.
- The Recognize face check and its signed result.
## Column B: Simulated in this lab
- The agent, the lab's rules and the tools.
- The lab's server stands in for the gateway.
## Verdict
An approval runs one call, for one person, once.
