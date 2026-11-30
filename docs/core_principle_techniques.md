**Techniques that enforce your core principle:**

1. **Hash first, process second.** Each segment is stored and hashed, and the hash is written to the append-only ledger before any STT or LLM job is allowed to start. The order is enforced in the queue, not just by convention. Afterwards, check the job timestamps to prove it.
2. **One segment per answer.** Tap to record, tap Done. Each answer, free story or correction is its own file with its own hash and start and end times. This makes audio-per-field playback simple and keeps corrections separate from the original.
3. **One defined file per segment.** Settle which file is hashed, whether it comes from Agora Cloud Recording or a MediaRecorder upload. If the recorder writes several fragments, combine them by a fixed, logged procedure and hash the result.
4. **Transcribe, then translate as separate steps.** This keeps the verbatim transcript and the English version as two stored artefacts, rather than one direct speech-to-English call.
5. **Mask before the LLM, unmask after.** Replace names, phone numbers, ID numbers and addresses with stable placeholders (`[PERSON_1]`). Use the same placeholder for the same value everywhere in the session, keep the map on your server, and re-hydrate only for display. Reject any output containing a placeholder you didn't send.
6. **Quote-grounding check in code.** Require every `original_language_quote` to be an exact substring of the masked verbatim transcript of its segment. If it isn't, downgrade the field to `ai_inferred` or reject it. Run the check on masked text so that masking and grounding don't fight each other.
7. **Two LLM passes.** The first structures the statement. A second, independent prompt produces the flags (inconsistency, assumption, allegation vs fact, missing). Run both at temperature 0 with schema-enforced JSON output, and on masked text only.
8. **Audio timestamps.** Use segment or word timestamps from the speech-to-text response if it provides them. I haven't confirmed that it does. If it doesn't, the per-answer segments already give you coarse offsets; chunk further if you need finer ones.
9. **Section-level re-processing.** A "Change this" correction becomes a new hashed segment, re-runs only that section, and writes a new version.
10. **Append-only, enforced by the database.** Each version stores the hash of the previous one. Revoke UPDATE and DELETE on the audit tables from the app's database role, and turn on Object Lock for the audio bucket.
11. **Server-side masking** of phone and ID numbers in the officer list view.
12. **Mock service interfaces for Demo Mode.** The transport, speech, masking and LLM services each have one interface, which backs both the real and the mocked calls. Demo Mode skips Agora entirely.
13. **Evaluation set.** Include:
    - assumption-trap sentences;
    - contradictory times;
    - missing-information cases;
    - PII traps (numbers and names spoken in each language);
    - a few audio clips per language, including noisy station backgrounds.
