A product manager writes:

> We want an assistant that drafts replies to customer questions about refunds. Can you check
> whether it's good and give us an accuracy number? We have a folder of old support emails and
> our refund policy. Some of the emails are really about something else, and sometimes the bot
> takes forever.

Write the task specification you would agree on **before** running anything. Cover:

1. the decision this evaluation supports
2. the unit of analysis, and which cases are eligible or excluded
3. what the system may see and use
4. the pass criterion, with one borderline example and which side it falls on
5. what happens to timeouts, errors and empty drafts
6. the headline metric, with its numerator and denominator
7. at least one failure that is unacceptable whatever the average is
8. the decision rule

Where the request leaves something open, choose, and say that you chose. Aim for 200 to 400
words. Someone who was not in the meeting should be able to grade drafts from your text alone.
