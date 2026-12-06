# Face approval for agent actions — talk track

## Open

Agents act for people. Some actions need the person, not a click. This lab asks for their face, then proves the approval was for exactly this call. PingAir and Emma are fictional; the agent is scripted.

## Sign in, then a read

Sign in (Mock: the simulated Emma Hartley). Ask “What’s on my itinerary?”. Reads need no approval under the lab’s rules. Select any step to show its request and response.

## A refund is held

Ask “Refund my cancelled flight, $480”. The lab rule holds refunds over $200. The card names the tool, the amount, the agent and the person, with a five-minute window. Nothing runs until you approve, deny or the window ends.

## Try to change the call

Open **Try to misuse an approval** on the card and press **Agent changes the call after you approved**: the agent presents the approval with $1,480. The signature is valid, but the signed amount does not match, so the check refuses it on the call details. The call stays held.

## Approve with your face

Press **Face matches (simulated)**. The lab issues the transaction for this hold, the simulated Recognize key signs it, and the lab’s server checks the signature, the person, the call, the agent, the nonce and the time. The refund runs once; the same approval cannot run another call.

## How it works

Walk the ten checks in order and the sample signed transaction. Say plainly: the lab’s server stands in for the gateway; the Privilege gateway does not run this check today.

## Real

Owner only. PingOne sign-in and the Recognize face check are real, and the lab’s server verifies the signed result against the Recognize key set. The agent, the rules and the tools stay simulated.
