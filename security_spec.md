# BMS Security Specification (Phase 0)

## Data Invariants
1. Every document ID must satisfy `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
2. A user can never self-assign or elevate `role` (e.g., to `admin`, `coe`, or `teacher`) on profile create or update; self-created profiles must have `role == 'student'` unless created by a verified bootstrapped COE/Admin (`v.manohar1290@gmail.com` with `email_verified == true` or an entry in `/admins/{uid}`).
3. PII (`email`, `identifier`, `department`) in `/users/{userId}` is strictly isolated to the owning user (`request.auth.uid == userId`) or a verified admin.
4. All writes require verified email (`request.auth.token.email_verified == true`) and server timestamps (`request.time`).
5. `svgAssets`, `markSnapshots`, and `notifications` enforce owner matching on `create`, strict `affectedKeys().hasOnly(...)` on `update`, and owner/admin filtering on `list` (`resource.data.ownerUid == request.auth.uid` or `resource.data.userUid == request.auth.uid`).

## Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read of `/users/u1`
2. Unauthenticated write to `/institution/primary`
3. Student self-creating `/users/u2` with `role: "coe"`
4. Student updating `/users/u2` to include shadow field `isAdmin: true`
5. Spoofed admin email with `email_verified: false` attempting write to `/institution/primary`
6. Non-owner reading `/users/other-uid`
7. Oversized document ID (`> 128` chars) in `/svgAssets/<long-id>`
8. Invalid SHA-256 hash (`marksHash: "not-a-hash"`) in `/markSnapshots/s1`
9. Client forging `createdAt` timestamp not equal to `request.time`
10. Broad list query on `/notifications` without owner match
11. Non-owner deleting another user's `/svgAssets/asset-1`
12. Mutating immutable `ownerUid` on `/markSnapshots/s1`
