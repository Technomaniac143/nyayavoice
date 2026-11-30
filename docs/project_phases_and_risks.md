| Phase | What happens | Done when |
| --- | --- | --- |
| 0. Verify and lock | Read the full orders for the court cases; fix the "deplorable" vs "reprehensible" wording; draft the impact statement (language first, then wording and ethics); add the missing slides to the deck. Check Agora's pricing, India area guarantee, encryption modes and Cloud Recording output format; decide Node or Python for the backend | Every cited case and vendor claim is marked verified |
| 1. Generate and triage | Run the app-builder output; fix build errors; confirm Demo Mode works end to end with the three seed cases, using MediaRecorder and no Agora | The complainant flow and officer dashboard run with no keys |
| 2. Transport and evidence | Token service (`/session/start`), Agora channel with encryption and the India area, Cloud Recording into the Mumbai bucket, webhook → hash worker → ledger, `leaveChannel` and stop-recording on Done, and an orphan sweeper | A recording lands in our bucket, and its hash is in the ledger before any AI job runs |
| 3. One real language | Wire the queued pipeline with real Sarvam calls for a single language (Hindi or Tamil): verbatim transcript, translation, structuring, spoken read-back played on the tablet | One real complaint goes in and comes back as audio |
| 4. Guardrails | Add PII masking and unmasking, the grounding check on masked text, the two-pass flags and the correction loop; build the trap-case and PII-trap test sets | Trap cases never produce an unsupported claim, and no PII trap leaks to the LLM |
| 5. Officer side | Audio-clip playback per field, flag chips, the separate AI suggestions panel, the edit log, approval and final read-back; revoke UPDATE and DELETE on audit tables | Every edit is logged, audio plays from each field, and the app role cannot alter audit rows |
| 6. All nine languages | Roll out the remaining languages; test TTS coverage and the fallback; test on a tablet in portrait; test on a network that allows only port 443, and with Agora switched off | Each language passes the same end-to-end test |
| 7. Polish and submit | Accessibility pass, a cost-per-FIR measurement, then the demo video, the final deck and the impact statement | Submission pack complete |
| 8. Stretch | Role-based login hardening, Object Lock and encryption at rest, the public-facing hash check, multi-station support | Only if time remains |

**Main risks:**

- **Speech-to-text accuracy on dialects:** test early with real recordings, including noisy ones. Check that noise suppression doesn't hurt accuracy.
- **Text-to-speech language gaps:** have the browser voice ready as a fallback.
- **The LLM adding wording:** the grounding check catches this.
- **Runaway Agora costs:** orphaned channels or recordings. Mitigations are short token expiry, an explicit stop on Done, a sweeper and usage alerts.
- **Station firewalls:** Cloud Proxy, with the MediaRecorder upload fallback.
- **Hashing the wrong file:** pin down the recording format in Phase 0 and test it in Phase 2.
- **PII masking misses in Indian-language text:** use number rules for every script, NER on the English text, and a PII trap set. Be honest in the pitch that the speech provider still receives the raw audio.
- **Agora eating the build time:** keep the MediaRecorder path working throughout. Agora is a transport swap, not a rewrite.
- **Overclaiming in the pitch:** keep unverified court claims and vendor guarantees out until Phase 0 is done.
