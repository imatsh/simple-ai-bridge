# Universal AI Parkour Algorithm (Field-Tested & Proven on Paper 1.21.6)

Proven live on 13 Dec 2026: an AI buddy climbed a starter step and cleared all 9 floating rainbow pads onto the Emerald Finish Pad `(534, 151, 499)` in **100% vanilla physics** (zero teleports, zero Jump Boost, zero skipped pads).

Designed so **even small local Ollama models** can beat any kid-built or auto-generated parkour course with one tool call instead of guessing block-by-block jump ticks.

## Why Standard Pathfinders Fail on Parkour
1. `mineflayer-pathfinder` only plans straight cardinal (`±X` / `±Z`) jumps — on diagonal floating pads it walks off the edge trying to approach from underneath.
2. Generic "floating block" scans pick up overhanging roofs, stairs, and hanging lanterns as fake pads.
3. Fixed-timer sprints either jump too early on `3+`-block gaps or overshoot `2`-block gaps on `1×1` pads.

## The 4-Step Universal AI Parkour Recipe

1. **Pad Vision (Exact Course Geometry)**
   - Prefer reading the course's `pads[]` list directly from Simple AI Bridge when available, OR scan for solid pad blocks with 2 blocks of air above (excluding roof stairs/fences/lanterns) and deduplicate pad centers ordered from Start → Finish.
   - Always ensure a 1-block starter step leads onto Pad #1 so players and bots can climb on from flat ground without Jump Boost.

2. **Legit Start Climb**
   - Walk cleanly up the starter step onto Pad #1 before starting the jump loop. If the bot falls mid-run, always walk back to Pad #1 — never pathfind underneath a high pad.

3. **Distance-Matched Edge-Detect Takeoff (`jumpToPad(curPad, nextPad)`)**
   - Compute horizontal gap `gap = hypot(nextX - curX, nextZ - curZ)`.
   - **Short gap (`≤ 2.45` blocks):** aim at `nextPad` center, settle briefly (`sneak` 140ms), then **walk** (`sprint = false`) forward and fire `jump` at `0.28` blocks past `curPad` center.
   - **Long gap (`> 2.45` blocks):** aim at `nextPad` center, **sneak-back** (`180ms`) toward the far edge of `curPad` for sprint runway, then **sprint** (`sprint = true`) forward and fire `jump` at `0.28` blocks past `curPad` center.

4. **Mid-Air Steer & Sneak-Brake Landing**
   - Keep aiming at `nextPad` center while airborne.
   - The exact tick horizontal distance to `nextPad` center drops below `0.42` blocks, release `forward`, `sprint`, and `jump`, and hold `sneak` until `entity.onGround` + `180ms` settle so the bot sticks dead-center on a `1×1` pad without sliding off.
   - Verify `horiz < 0.95 && pos.y >= nextPad.y + 0.8` before advancing to the next pad.
