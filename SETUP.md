# Setup

1. Run `opencode --version`. These files use the version 2 format, so upgrade first if it shows 1.x.
2. Unzip into an empty project folder, keeping the hidden `.opencode` folder. Then run `git init`.
3. Fill in `docs/SHOP.md`.
4. Start `opencode` in that folder, connect your model provider, and check the active agent is `lead`.
5. Permission test: ask lead to add a line to `SETUP.md`. It should be blocked from editing it.
6. Run `/phase 1`, read the plan, then approve it.
7. After each phase: `/verify`, review the diff yourself, commit, push.

Switching computers: `/handoff`, commit, push; on the other machine pull, then `/catchup`.

Models: agents have no fixed model, so subagents use the session's model. To override one,
add `model: provider/model-id` to the frontmatter of its file in `.opencode/agents/`.
