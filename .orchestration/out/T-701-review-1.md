# T-701, first look: review by t1b3, 2027-01-01
Accepted as the direction: the frame, the surfaces, the type scale, the marks, Home's order, the week you can pull. Bars, arrow keys, quick choices and reload in the setup work. Go on with it.
**Please change**
1. **P1 Home after the day has passed.** My pictures are from about 18:00. The card says "Was planned for 09:00", the line of the day ends at 14:00 without a mark for now, and the sentence on top says only "3 tasks planned". The owner needs: what is still open, that the planned time is over, and a direct way to replan. Check Home and Today at 08:00, 11:15, 18:00 and 23:30, and on a day without work.
2. **P2 "First day" contradicts itself:** a request waits and a model was called, but "No agent has run yet". A new ATLAS has no request, no run and no model call. Correct the sample data, then look at Home again: the right column will be almost empty, and that is what the owner really sees first. Give that space a purpose or let the main column use it.
3. **P2 Setup, large empty area** below the short steps (goal, time, start) at 1440x900 and wider. Use the height: the question and its answer may stand in the middle of the height of the week, or be larger. The buttons should not jump between steps.
4. **P3 The rail is all grey.** The marks are good; let each have a quiet trace of its own colour, full when active.
5. **P3 A dashed outline** means "not set" on a day and "not possible yet" on Next. Give the button another look.
6. **P3 Home at 1920:** the right half of the first card is empty. The next one or two outcomes could stand there.
Still to check by me: the last step, the first plan, light theme.
**Second look: last step, first plan, light.** The last step is clear and light looks as finished as dark. Two more points:
7. **P1 The first plan at 18:00 proposes 09:00 to 09:45 today**, a time that is over. The setup should end with a plan the owner can use: late in the day, offer tomorrow, or the time that is left today. Look at what the real API does with the current time; if it cannot, tell me the exact request and answer, and I change the backend.
8. **P2 The first plan opens as a small dialog at the top of a dark, empty page.** This is the moment the setup was for. Show it as a page or a large, calm view: the day, why this is first, what was assumed, and Accept as the one clear action.
**Third look, 18:12: points 1 to 8 are solved.** Home in the evening, the first day and the plan page are right. Small ones left:
9. P2 Today after accepting a plan without start times: in "Schedule" the titles are pushed to the right or the middle; they belong at the left, above their length.
10. P2 "First step: Start with: I can explain it in five sentences" only repeats "Done when". Show a first step only if there is a real one (say where the text comes from if it is the API).
11. P3 Home at 11:10: two tasks are past their time, but only the sentence says so. Make them reachable from the first card, at 1920 in its empty right half.
12. P3 LOOM has no first step on the first day: "See how your agents are set up", to /loom.
Evening planning in the backend: t1b3 does it.
