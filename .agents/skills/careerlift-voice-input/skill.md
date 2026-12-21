---
name: careerlift-voice-input
description: Implement or review CareerLift microphone access, recording, audio conversion, Gemini transcription and editable transcript review.
---

# CareerLift Voice Input

## PRD justification
Source: docs/careerlift-prd-v0.3.md, F12.
Exact excerpt: "empty recordings are rejected; returned text enters the editable composer without automatic submission"

## Load when
Working on microphone controls, recording, audio conversion, transcription or transcript review.

## Skip when
Editing text-only or image-only features that do not affect voice input.

## Steps
1. Read root agent.md and PRD requirement F12.
2. Read the user-data/privacy skill before changing audio storage or retention.
3. Keep Phase 1 work limited to documentation.
4. Resolve Q04 preprocessing accounting, Q06 audio retention and Q12 conversion feasibility before dependent implementation.
5. Verify recording and audio-format support in the target browsers.
6. Ask before installing conversion dependencies outside the permitted stack.
7. Keep the microphone button inside the Dashboard chat composer.
8. Request microphone permission with getUserMedia after the user's recording action.
9. Record audio using MediaRecorder and display the recording state.
10. Stop recording at 60 seconds and process the captured audio.
11. Release microphone tracks when recording stops, is cancelled or the user leaves.
12. Prevent overlapping recordings.
13. Convert WebM to OGG or MP3 before sending, as required by the assignment.
14. Do not treat changing a file extension as audio conversion.
15. Reject empty recordings with a clear message.
16. Handle denied permission, unsupported formats and conversion failures.
17. Keep typed input available when voice input fails.
18. Check authentication and available daily allowance on the server before transcription.
19. Enforce the agreed audio-validation and preprocessing limits.
20. Make Gemini transcription calls only on the server.
21. Verify usable free API access before live transcription; preserve the owner's ₹0 budget.
22. Return the transcript to the editable chat composer.
23. Let the user correct the transcript before explicitly sending it.
24. Do not automatically generate an AI answer after transcription.
25. Follow the agreed audio-retention and cleanup policy.
26. Keep recordings, private transcripts and credentials out of diagnostic logs.
27. Test ordinary recording, empty input, the 60-second limit, cancellation, permission denial and exhausted allowance.
28. Distinguish mock checks from live transcription and report actual results.

## Done checklist
- [ ] Recording starts only after user action and permission.
- [ ] Recording stops at 60 seconds.
- [ ] Microphone access ends when recording stops or is cancelled.
- [ ] Required audio conversion produces a valid supported format.
- [ ] Empty recordings and permission failures are handled clearly.
- [ ] Server authentication and allowance checks protect transcription.
- [ ] Users can edit the transcript before sending.
- [ ] Typed input remains usable when voice input fails.
- [ ] Live transcription is verified without owner spending before completion is claimed.

## Short example
Deny microphone permission during a browser test. Verify that the app explains the issue and still allows the user to type a request.

## Pending decisions
Q04 preprocessing accounting, Q06 audio retention and Q12 conversion tooling remain unresolved.
Verify browser support and free Gemini access before live transcription.