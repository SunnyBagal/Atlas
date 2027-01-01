# T-701 design: one page
**Idea.** Atlas is an instrument for time and attention. Time is the one thing drawn as a material: a solid bar you can hold, the same in HELM's setup, in Week, on Today and on Home. Everything else stays quiet.
**The one bold element** is the week instrument (seven bars to pull) and its child, the day line (real blocks on real hours, with an amber mark for now). No other decoration.

## Tokens
| Level | Dark | Light | Use |
|---|---|---|---|
| frame `--bg` | #0D0D0E | #EBE9E4 | rail, top bar, wells inside panels (inputs, tracks) |
| sheet `--ground` (new) | #121417 | #F7F6F3 | the work area; its corner is rounded, so the frame reads as behind it |
| `--panel` | #1A1D21 | #FFFFFF | objects. Light on the upper edge (`--edge`), no drawn border |
| `--raised` | #24282E | #EFEDE8 | controls, selected rows, menus |
Text #EEF0F2, quiet text #A8B1BC (6.8:1 or better on every level), control borders 3:1. Agent colours unchanged. New: `--now`, a warm amber used only for the present moment. Checked with a script, and by axe in the browser.
**Type.** Hanken Grotesk, already bundled. 12.5 / 14.5 body / 16 / 19 / 24 / 32, and 44 for a number that is the point (time available). Titles 620 weight, tight; quiet text is never smaller than 12.5.
**Shape.** Controls 9 px, panels 14, the main object 20. Space 4 to 48. Motion 160 to 320 ms, strong ease-out, only for: a step that moves on, a bar that fills, an item that gets done.
**Agents.** Nine own marks in one construction: a soft shape for the material, a solid shape for what the agent does to it (Lens: two circles, the overlap solid. Loom: threads over and under). Shown in the rail, in the workspace header and where the agent speaks.

## Home
    Friday 1 January                                            what the day holds, in one sentence
    ┌ Now: one action ───────────────────────────┐  ┌ Waits for your decision ┐
    │ mark Helm   title, reason, when            │  │ the exact request       │
    │ [direct button]                            │  │ [Review and decide]     │
    └────────────────────────────────────────────┘  └─────────────────────────┘
    ┌ Today: day line with blocks, free time and now. 4 h 10 of 5 h ───────────┐
    Agents: real state and next step, two columns     │  Done lately: runs, work
First action: the current or next planned outcome; without a plan, what the API puts first.
New owner: the same page. "Now" is the setup with an empty week in it, each agent says what it is for and its first step, and each part changes to its normal form when its data exists. Nothing to dismiss.

## HELM setup
    ● Goal  ○ Proof  ○ Time  ○ Start  ○ First task  ○ Ready
    ┌ one question, large ───────┐   ┌ Your week, fills while you answer ─────┐
    │ answer, examples to click  │   │  ┆   █   █   ┆        pull a bar,      │
    │ [Back]     [Skip] [Next]   │   │  ┆   █   █   ┆        type, or arrows  │
    └────────────────────────────┘   │ Mon Tue Wed Thu    total: 4 h, 3 days… │
At "Time" the picture becomes the control. Not set: dashed and labelled "not set". Zero: a solid base line, "no work". On a phone the bars lie down, so a finger still scrolls. Step in the address, answers kept for the browser session. The end saves the same records as before, plus the first task if one was written, and opens the first proposed plan.

## Rest of HELM
Today: left the next outcome, large, with its first step and a direct button, then the others; right the schedule; worth-a-look beside or below. Week: seven columns standing on the same bars. Lists get a clear first column, quieter meta and space instead of lines.
**Changed after checking it against the brief:** dropped a greeting and a row of number tiles (say nothing), equal agent cards (all weigh the same) and a progress ring (fake score).
