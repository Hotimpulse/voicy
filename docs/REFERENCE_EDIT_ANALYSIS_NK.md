# North Korea video reference-edit analysis

Reference files:

- Raw source: `G:\EDIT CACHE\new nk vid\DJI_20251207134740_0035_D.MP4`
- Human Premiere export: `G:\EDIT CACHE\new nk vid\NKVID_NOMUSIC.mp4`
- Automated attempts: `G:\EDIT CACHE\new nk vid\rough-cuts`

## Measured comparison

| Version             | Duration |               Retained ranges |
| ------------------- | -------: | ----------------------------: |
| Raw source          |    52:32 |                           n/a |
| Human edit          |    13:48 | about 96 inferred source runs |
| Automated attempt 1 |    47:02 |                            35 |
| Automated attempt 2 |    26:17 |                           159 |
| Automated attempt 3 |    11:06 |                            74 |
| Automated attempt 4 |     1:17 |                            15 |

The full human subtitle transcript contains 2,439 normalized words. Exact transcript alignment mapped
1,983 of them (81.3%) back to the 52-minute source. The unmatched opening is approximately 1:57 and
appears to come from another source clip, so a single-input rough cut of the 52-minute file cannot
reconstruct that introduction.

Against the 177 source transcript segments from automated attempt 3:

- human-selected segments: 98;
- AI-selected segments: 41;
- selected by both: 28;
- AI selection precision against the reference: 68.3%;
- AI selection recall against the reference: 28.6%.

The human edit is chronological. Its inferred retained runs have a median output duration of 5.56
seconds, with a median 13.65 seconds of discarded source between retained runs. The automated
11-minute attempt had a similar median range duration of 6.46 seconds. Selection intent—not basic
cut cadence—was therefore the dominant quality problem.

## Editorial behavior demonstrated by the human edit

The reference deliberately keeps:

- jokes, playful speculation, and funny visual details;
- direct audience interaction and calls for comments;
- personal reactions and conversational tangents;
- repeated flag, missile, smile, and smartphone observations when they act as a running checklist
  or recurring joke;
- multiple distinct examples of the same broad topic;
- compact portions of otherwise weak transcript runs.

The previous AI prompt incorrectly classified many of those elements as irrelevant documentary
tangents or semantic duplication. It optimized for a sober documentary rather than the creator's
personality-driven commentary.

## Pipeline rules derived from the reference

1. Preserve chronological source order.
2. Treat recurring motifs as intentional structure.
3. Remove repetition only for nearby alternate takes or redundant restatements.
4. Prefer one complete comedic, explanatory, or observational beat per bite.
5. Permit multiple exact bites from one speech run.
6. Preserve clean humor, opinion, questions, and audience interaction.
7. Use the duration target as a ceiling, not a reason to backfill rejected material.
8. Reject pathological sparse model responses instead of presenting them as successful scripts.
