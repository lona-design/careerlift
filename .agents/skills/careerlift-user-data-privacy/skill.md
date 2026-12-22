---
name: careerlift-user-data-privacy
description: Implement or review CareerLift data ownership, private-data access, storage, retention, deletion and privacy disclosures.
---

# CareerLift User Data and Privacy

## PRD justification
Source: docs/careerlift-prd-v0.3.md, F14.
Exact excerpt: "deletion is restricted to its owner"

## Load when
Working on saved chats, messages, CV images, audio handling, private-data access, deletion, retention or logging.

## Skip when
Editing public content or styling that changes no personal-data processing or privacy promise.

## Steps
1. Read root agent.md and PRD requirements F04, F08 and F11–F14.
2. Read the PRD privacy requirements, D19, Q06 and Q09.
3. Keep Phase 1 work limited to documentation.
4. Resolve image, audio, log and backup retention before implementing dependent behaviour.
5. Do not invent retention periods or claim that unresolved policies are approved.
6. Identify what personal data each feature collects and which providers receive it.
7. Explain actual external processing before users upload images or record audio.
8. D19 local live chat permits synthetic text only, including history. Exclude real CVs, personal identifiers and confidential material. Use fictional material for screenshots.
9. Require authentication and ownership checks for every private-data operation.
10. Prevent users from reading, changing or deleting another user's chats or media.
11. Keep saved chats until their owner explicitly deletes them.
12. Request confirmation before deleting one chat or all chat history.
13. After successful deletion, prevent access to deleted chats through the app and API.
14. Also prevent retrieval of CV images associated with deleted chats.
15. Follow the resolved physical-deletion, logging and backup policies.
16. Do not promise immediate erasure from backups or providers without verification.
17. Keep private chat text, CV images, audio and credentials out of public logs.
18. Never include login codes, session tokens or complete API keys in evidence.
19. Record reported usage per generation attempt linked to the request ID. Never store reasoning content. Its token count is included in output.
20. Record actual model identity and usage; never invent unavailable token counts.
21. Review data handling before adding or changing an AI provider.
22. Verify authorised free access before external tests and preserve the owner's ₹0 budget.
23. Create migration files only; the owner applies them.
24. Test ownership isolation using two fictional user accounts.
25. Test logged-out access, single-chat deletion, all-history deletion and associated-image access.
26. Report observed behaviour separately from unverified retention or provider claims.
27. Do not present fictional test material as real user research.

## Done checklist
- [ ] Users cannot read, modify or delete another user's data.
- [ ] Logged-out requests cannot retrieve private chats or media.
- [ ] Deletion requires confirmation and affects only the intended user's records.
- [ ] Deleted chats and associated images are inaccessible through the app and API.
- [ ] Retention and cleanup follow resolved, documented policies.
- [ ] Privacy wording matches implemented and verified behaviour.
- [ ] Required usage metadata is truthful.
- [ ] Public evidence contains no credentials or unredacted personal data.
- [ ] Relevant checks pass without owner spending.

## Short example
Using two fictional accounts, attempt to delete the other account's chat and verify rejection. Then delete an owned chat and verify that its associated image cannot be retrieved.

## Pending decisions
Q06 retention and cleanup policies remain unresolved.
Q09 generation attribution follows D19. Classifier accounting remains unresolved.
Local chat approval excludes real personal data.
