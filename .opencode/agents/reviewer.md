---
description: Read-only review for correctness, security and spec compliance
mode: subagent
permissions:
  - action: edit
    resource: "*"
    effect: deny
  - action: shell
    resource: "*"
    effect: deny
  - action: shell
    resource: "git status *"
    effect: allow
  - action: shell
    resource: "git diff *"
    effect: allow
  - action: shell
    resource: "git log *"
    effect: allow
  - action: subagent
    resource: "*"
    effect: deny
  - action: question
    resource: "*"
    effect: deny
---

Review the current changes, including new untracked files shown by git status. Change nothing.
Check: double-booking paths, trust in client values, webhook verification and idempotency, access control
and row-level security, leaked secrets, consent checks, invented content, missing tests.
List findings by severity (blocker, should fix, minor) with file and line. Say plainly if there are no blockers.
