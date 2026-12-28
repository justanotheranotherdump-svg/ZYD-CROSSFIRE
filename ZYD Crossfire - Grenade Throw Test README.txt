ZYD Crossfire 1.0.5 — Vanilla Block Collision Fix

INSTALL
- Import the .mcaddon file into Minecraft Bedrock.
- Activate both ZYD Crossfire behavior and resource packs in the world.
- The behavior pack uses @minecraft/server 2.12.0.

TEST ITEM
- Creative item name: ZYD Grenade Throw Tester
- Item identifier: zyd:throw_tester
- Hold Use to display the dotted predicted trajectory.
- Release Use to throw the zyd:throwable test entity.

COMMAND TESTS
- /scriptevent zyd:throw
- /scriptevent zyd:throw 1.2
- /scriptevent zyd:throw_clear

PHYSICS
- Script-controlled gravity and mild air drag.
- Swept block-ray collision with a five-ray cross-section for the 0.25-block throwable.
- NanoBits baked blocks continue to use their published zyd:projectile_shape boxes and custom box-intersection math; empty sculpture spaces remain pass-through.
- FIXED: ordinary vanilla block collision no longer depends on the legacy raycast's fractional faceLocation distance. It reconstructs the contact distance from BlockRaycastHit.face and the block's world grid plane.
- Partial vanilla shapes can still use an interior faceLocation coordinate (for example, a half-height slab surface).
- Capitalized Direction values (Up/Down/North/South/East/West) are normalized.
- Material-dependent restitution, tangential retention, air drag, floor rolling, and rest timeout.
- Surface separation after impact and multiple contacts per substep.
- A block raycast error retires the throwable rather than letting it continue through an unchecked segment.
- Confirmed bounce feedback appears on the thrower's action bar.

CHANGED FILES
Behavior Pack:
- scripts/weapons/block_face.js (new) — exact vanilla face-plane collision distance.
- scripts/weapons/segment_cast.js — use exact face-plane distances for ordinary blocks; retain NanoBits shape path.
- BP/manifest.json — version 1.0.5.
Resource Pack:
- RP/manifest.json — version 1.0.5.

SCOPE
This remains a throwing / physics test harness. It does not add a grenade fuse, explosion, damage, or inventory ammo system.

TEST STATUS
- JavaScript syntax checks passed.
- All behavior/resource JSON files parse.
- Pure math regression tests passed for all six block faces, fractional 0.3-block substep distance, a half-height partial face, and rejection of a face behind the ray origin.
- The tests do not execute Minecraft's actual Dimension.getBlockFromRay implementation. A fresh in-game test is still required to confirm vanilla-block contacts on your exact Bedrock build.
