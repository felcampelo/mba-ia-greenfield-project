---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-29T18:32:55.367744800-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-29T18:31:40.453559600-03:00"
issues:
  - id: IC-1
    status: resolved
    summary: "Testing guide mandates filesystem storage; TDs require S3 presigned URLs"
    resolved_by: phase-03-videos/TD-05
  - id: IC-2
    status: resolved
    summary: "TD-01 and TD-04 decide on libraries but the Libraries column is empty"
    resolved_by: phase-03-videos/TD-01, phase-03-videos/TD-04
  - id: AMB-1
    status: resolved
    summary: "Data recorded in the draft when the upload starts is not defined"
    resolved_by: phase-03-videos/TD-13
  - id: AMB-2
    status: resolved
    summary: "Codecs accepted inside MP4/WebM are not listed"
    resolved_by: phase-03-videos/TD-09
  - id: AMB-3
    status: resolved
    summary: "Outcome when the real size differs from the declared one is not defined"
    resolved_by: phase-03-videos/TD-02
  - id: AMB-4
    status: resolved
    summary: "What the unique URL returns, and to whom, is not defined"
    resolved_by: phase-03-videos/TD-11
  - id: AMB-5
    status: resolved
    summary: "Recovery of a video not enqueued depends on the client calling again"
    resolved_by: phase-03-videos/TD-14
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **IC-1** _(resolved_by phase-03-videos/TD-05)_ — Testing guide mandates filesystem storage; TDs require S3 presigned URLs. Resolution: integration and E2E tests use the real S3-compatible container, prevailing over the testing guide, to be updated during implementation.
- **IC-2** _(resolved_by phase-03-videos/TD-01, phase-03-videos/TD-04)_ — TD-01 and TD-04 decide on libraries but the Libraries column is empty. Resolution: packages and major versions recorded in the `Libraries` field; `library-refs.md` generated.
- **AMB-1** _(resolved_by phase-03-videos/TD-13)_ — Data recorded in the draft when the upload starts is not defined. Resolution: the title comes automatically from the original filename; editing belongs to Phase 04.
- **AMB-2** _(resolved_by phase-03-videos/TD-09)_ — Codecs accepted inside MP4/WebM are not listed. Resolution: MP4 with H.264/AAC; WebM with VP8/VP9/AV1 and Opus/Vorbis; videos without an audio track are accepted; HEVC rejected.
- **AMB-3** _(resolved_by phase-03-videos/TD-02)_ — Outcome when the real size differs from the declared one is not defined. Resolution: any difference deletes the object and moves the video to `error` with the reason.
- **AMB-4** _(resolved_by phase-03-videos/TD-11)_ — What the unique URL returns, and to whom, is not defined. Resolution: returns status, metadata, error reason and a 6-hour thumbnail URL, to the owner only.
- **AMB-5** _(resolved_by phase-03-videos/TD-14)_ — Recovery of a video not enqueued depends on the client calling again. Resolution: the job is enqueued before the video leaves `draft`; the worker accepts a video still in `draft`.
