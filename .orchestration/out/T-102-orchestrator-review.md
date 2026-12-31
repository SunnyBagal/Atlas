# Orchestrator review of T-102 (live, 2026-12-31)
Checked: home, roadmap, learn, lab, compare, datasets, settings, helm at 1440x900; home, lab, compare at 390x844. No horizontal page overflow and no page errors. Looked at: home, roadmap, lab, compare, learn, helm, and compare on mobile. Strong work: the transition strip, lesson gutter and gate panel are what the brief asked for.
1. **P1** First visit renders light on a light-mode Mac. The default must be dark; `system` and `light` are opt-in (backend side is H3). Take the final screenshots in dark, plus three in light.
2. **P2** Lab: when both visible tests report an import problem, show one message, not two copies (backend H2 supplies the text).
3. **P2** Lab at 1440: the signature line is cut off. Let the prompt column shrink or offer line wrap, and show that the code scrolls.
4. **P2** Home: the main card says "Review requests / 1 pending" without saying what. Show the approval's title and make the action explicit.
5. **P3** Roadmap: some edges run behind unrelated nodes (for example Judge calibration to Annotation), which reads as a false dependency. Route around, or show edges only for the selected node.
6. **P3** Mobile compare: the Gate decision is not in the first screen. Put it directly under the pass counts.
