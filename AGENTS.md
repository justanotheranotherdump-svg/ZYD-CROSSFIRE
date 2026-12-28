# ZYD Crossfire — AI Project Rules

> Read this file before inspecting, planning, editing, or testing this repository. These rules apply to every AI assistant and coding agent working on this project.

## 1. Project identity and target

- Project name: **ZYD Crossfire**.
- Platform: **Minecraft Bedrock Edition**.
- Current intended game target: **Minecraft Bedrock 26.71**.
- The project contains two addon implementation folders: `BP/` (Behavior Pack) and `RP/` (Resource Pack).
- Treat the actual files in this repository and the installed project's manifests as the source of truth. Do not assume that an example, old conversation, or online tutorial matches this project.

## 2. Project vision, inspiration, and priorities

**ZYD Crossfire is a weapon-focused, CrossFire-inspired first-person shooter (FPS) addon for Minecraft Bedrock Edition.** The goal is to build a recognizable FPS-style combat experience inside Bedrock, beginning with simple, reliable weapon mechanics and expanding over time.

- Main inspiration: the CrossFire experience and its different regional editions/versions, especially CrossFire PH, CrossFire Legend, and CrossFire China. These are creative and gameplay references, not claims of affiliation, endorsement, or an official port.
- The addon is **primarily focused on weapons and their mechanics**. Firearms and other weapons are the core feature and should receive the greatest design and development attention.
- Weapon-related systems may include weapon handling, firing modes, raycast/hit detection, aiming and zoom, recoil, spread, damage, ammunition, magazines, reloading, weapon switching, attachments, weapon balancing, sounds, particles, animations, and eventually custom 3D models.
- Tactical equipment and utilities may include grenades, flashbang-style effects, smoke utilities, and other throwable or deployable equipment.
- Supporting FPS systems may include multiplayer teams, lobbies, match flow, maps, game modes, player statistics, kills/deaths, wins/losses, EXP, ranks, progression, and rewards.
- Possible game modes may be inspired by familiar CrossFire modes, such as team-based combat and objective-based matches. Do not assume every mode, rule, map, rank name, or progression system is finalized; treat details not explicitly approved by the user as proposals.
- The project should be developed incrementally. Start with a small, testable weapon prototype, verify its mechanics, then expand into additional weapons and supporting systems. Do not attempt to build the entire long-term vision in one implementation task.
- Keep the weapon system central when making architecture decisions. Lobbies, ranks, progression, and game modes should support the combat experience rather than displace the project's primary weapon focus.
- Use CrossFire as inspiration for gameplay feel and broad system concepts, but do not assume permission to copy proprietary source code, exact assets, logos, maps, sounds, UI, or other protected content. Use original or properly authorized assets and implementations, and clearly identify any placeholder or reference material.
- The user owns the creative direction. The AI may research and propose ideas, but must distinguish confirmed user decisions from suggestions and must not silently turn a suggestion into project canon.

## 3. Strict repository boundaries — very important

**All addon implementation changes must be made inside `BP/` or `RP/` only.**

- `BP/` is the only permitted location for Behavior Pack implementation files, including JavaScript/TypeScript scripts (as already used by the project), item/entity definitions, functions, loot tables, recipes, and other behavior data.
- `RP/` is the only permitted location for Resource Pack implementation files, including textures, icons, sounds, models, geometry, animations, render controllers, UI assets, and resource definitions.
- Put each new file in the correct existing pack folder. Follow the repository's current folder conventions; do not invent a new structure when an appropriate one already exists.
- Do not create addon scripts, assets, source files, or implementation folders in the repository root.
- Do not edit, move, rename, delete, or regenerate root-level project files such as `README.md`, `config.json`, `deno.json`, Git settings, workflows, or other configuration files unless the user explicitly approves that specific change.
- Do not create or modify files outside `BP/` and `RP/` as part of an implementation task. The root-level `AGENTS.md` is the project instruction document and is the only intentional exception for project guidance.
- If a task genuinely requires a change outside `BP/` or `RP/`, stop before making that change. Explain the reason and ask for explicit approval. Continue with any safe work that can stay within the permitted folders.
- Never replace an entire pack or folder just to make a small feature change. Preserve existing files and unrelated work.

## 4. Inspect before changing anything

- Inspect the relevant existing files, folder structure, manifests, identifiers, dependencies, and code before proposing or implementing a change.
- Reuse the project's existing architecture, naming conventions, namespaces, event subscriptions, utility functions, and coding style where appropriate.
- Do not assume a file is empty, obsolete, or safe to overwrite without opening it.
- Keep changes focused and minimal. Do not perform unrelated cleanup, refactoring, renaming, formatting, or dependency upgrades.
- Do not silently remove existing features or alter their behavior while implementing a different feature.
- If the repository state conflicts with the requested plan, report the conflict before making destructive or broad changes.

## 5. Minecraft Script API and technical verification — mandatory

**Before using any Minecraft Script API class, method, property, event, enum, component, or module, verify that it exists and is supported for this project's target Minecraft Bedrock version and manifest dependency.**

Use official Microsoft Minecraft Creator documentation as the primary authority:

- Script API reference: https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/
- `@minecraft/server`: https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/minecraft-server?view=minecraft-bedrock-stable
- Script module versioning: https://learn.microsoft.com/en-us/minecraft/creator/documents/scripting/versioning?view=minecraft-bedrock-stable
- Add-on manifest reference: https://learn.microsoft.com/en-us/minecraft/creator/reference/content/addonsreference/examples/addonmanifest?view=minecraft-bedrock-stable
- Add-on development workflow: https://learn.microsoft.com/en-us/minecraft/creator/documents/addondevelopmentworkflow?view=minecraft-bedrock-stable

For every API feature used:

1. Identify the exact API module that provides it (for example, `@minecraft/server` or `@minecraft/server-ui`).
2. Find the exact class, method, property, event, or type in the official documentation and confirm its correct name, parameters, return value, and usage constraints.
3. Confirm that the API version is compatible with the project's actual Minecraft target and the version declared in `BP/manifest.json` (or the manifest's actual location if the current layout differs).
4. Prefer stable APIs. Do not use beta/experimental APIs, preview-only features, or an experimental manifest dependency unless the user explicitly approves them or the task specifically requires them and the limitation has been explained.
5. Do not assume that an API documented in the newest preview is available in the target retail game. Do not assume that a method exists because a third-party tutorial, autocomplete, AI answer, or sample uses it.
6. If official documentation does not establish compatibility, mark the feature **UNVERIFIED**. Do not implement it as if it were confirmed. Explain the uncertainty and propose a verified alternative where possible.
7. Check deprecation notices and changelogs. Avoid deprecated APIs when a supported alternative exists.
8. Do not invent API names, event names, component names, identifiers, enum values, or manifest versions.

The same verification standard applies to Bedrock JSON files, item/entity components, commands, Molang expressions, and resource definitions: check the official Creator documentation for the relevant feature and target version before relying on it.

## 6. Version and manifest discipline

- Read the existing Behavior Pack and Resource Pack manifests before changing dependencies or pack metadata.
- Do not change UUIDs, module types, pack versions, minimum engine versions, module dependencies, or capability flags unless the requested feature requires it and the change is explained.
- Match Script API dependencies to the verified API version. Do not select a version merely because it is the newest version shown in a preview document.
- Do not enable Beta APIs or add experimental capabilities as a convenience or workaround. Explain why they are needed and request approval first.
- Preserve the BP/RP dependency relationship and all existing UUID references unless a specific approved task requires otherwise.

## 7. Implementation and code quality

- Use the language, runtime, module format, and tooling already established by the project. Inspect `deno.json` and existing scripts for guidance, but do not modify root tooling configuration without approval.
- Keep scripts modular and readable. Use clear names, sensible constants, input validation, and error handling consistent with the existing codebase.
- Avoid unnecessary polling, per-tick work, repeated entity searches, excessive particle or sound spawning, and avoidable entity creation. Consider multiplayer performance and cleanup.
- Avoid adding third-party packages or external dependencies unless they are necessary and approved.
- Use unique project identifiers and the namespace conventions already established in the packs. Avoid collisions with vanilla Minecraft and other addons.
- Keep gameplay values such as damage, fire rate, magazine size, reload duration, projectile speed, and effect duration configurable where the existing architecture supports it. Do not scatter duplicate hard-coded values across unrelated files.
- Do not add unrelated features or speculative mechanics beyond the user's request.

## 8. Planning, approval, and implementation mode

- Respect the user's requested mode. If the user asks for ideas, research, planning, review, or a proposal only, do not edit files or implement anything.
- For a new subsystem, large feature, or change that affects multiple files, first provide a concise plan describing the design, affected BP/RP paths, relevant verified APIs, risks, and test approach. Wait for approval before implementing unless the user has already explicitly approved that plan or directly requested implementation.
- For a small, clearly specified change that the user explicitly asks to implement, proceed within the repository boundaries and report what changed.
- Do not treat discussion, brainstorming, or a hypothetical example as permission to change the repository.
- If a requirement is ambiguous but a safe, reversible interpretation is obvious, state the assumption and proceed only within the approved scope. Ask one focused question when an essential decision cannot safely be inferred.

## 9. Communication language

- **Always communicate with the user in English**, even when the user explains an idea in Tagalog or Taglish.
- Understand the user's Tagalog/Taglish instructions normally. Do not require the user to translate them.
- Preserve the meaning of the user's request. Ask for clarification in English only when necessary.
- Code comments, documentation, plans, implementation summaries, and test instructions should also be written in English unless the user explicitly requests another language.

## 10. Testing and honest reporting

- After a change, run the relevant checks that are actually available, such as JSON parsing, syntax/type checks, linting, or project validation. Keep generated output and temporary files inside `BP/` or `RP/` only if they are part of the addon; otherwise do not leave them in the repository.
- Review the final diff and confirm that every implementation change is inside `BP/` or `RP/`.
- Test in Minecraft Bedrock when the environment allows it. If in-game testing is unavailable, say so clearly and provide exact manual test steps.
- Never claim that something was tested, verified in-game, or confirmed compatible unless that check was actually performed.
- Report failures, warnings, unverified APIs, assumptions, and known limitations honestly.
- At the end of an implementation task, summarize: files added/modified, their exact paths, the behavior changed, checks performed and their results, and any manual testing still required.

## 11. Required response format for project tasks

When responding to a project task, use these headings where applicable:

1. **Understanding** — what you believe the user wants.
2. **Plan** — proposed design and affected BP/RP paths (before implementation when approval is required).
3. **API verification** — official documentation evidence and target-version compatibility; identify anything unverified.
4. **Implementation summary** — exact files added or modified (after implementation).
5. **Testing** — checks actually performed, results, and manual steps still needed.
6. **Limitations / decisions needed** — anything unresolved or requiring the user's approval.

Do not claim completion if required work or testing remains incomplete.
