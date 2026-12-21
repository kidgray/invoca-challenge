# Prompt Examples

A curated selection of prompts I gave Claude Code while building this project. It gives reviewers a view of how I direct agentic development: how I frame problems, constrain the agent, and check its work.

This isn't a complete log. Each entry was picked because it shows a decision about architecture, scope, verification or process. Prompts are quoted verbatim, followed by a short note on what each one was meant to achieve and what came of it.

---

## 1. Adversarial review of my own design before writing code

**Phase:** Design, before any scaffolding.

> Review author-dev-docs/system-design-baseline-doc.txt, all docs in the challenge-docs directory and check to see whether system-design-baseline-doc.txt fulfills the requirements stipulated by Conversation Intelligence Async Assessment_ Build Candidate Prompt.docx.
>
> Take the role of a Software Architect and review system-design-baseline-doc.txt. Provide constructive criticism and suggest improvements in line with industry best practices when and where necessary. Do not be overly obsequious. When suggesting changes, include your reasoning. Output the result of your analysis into a Markdown file named system-design-proposal-analysis.md and place it in the author-dev-docs directory.
>
> Throughout the development process, ensure the README.md is updated in accordance with the guidelines of the Build Candidate Prompt document mentioned before, and also create and maintain a file named prompt_examples.md that provides a list of some of the prompts I used while developing the demo app so as to provide reviewers with an idea of the kinds of prompts I write when doing Agentic development. Make sure the prompts you use are, in your estimation, the ones that best exhibit my critical thinking and software architecture skills.

**What it was meant to achieve:**

- **Review the design before building on it.** I asked for my own design to be checked against the brief and the real data before any code existed, when changes are cheapest.
- **Get honest criticism.** "Do not be overly obsequious" and "include your reasoning" were there to get findings I could accept or reject on their merits, not agreement with what I'd written.
- **Trace the design to its sources.** The review had to check the design against the brief, the CSVs and my own setup instructions, not just judge it in isolation.
- **Keep the deliverables current.** Setting up the README and this file from the first session means the decision summary is written as decisions are made, not reconstructed at the end.

**Outcome:** The review found that the baseline omitted the brief's one mandatory requirement (outcomes by marketing source). It also found that the baseline had no mechanism to produce real-time events from static data, and no ingestion rules for a dataset that is an update log. See [`system-design-proposal-analysis.md`](system-design-proposal-analysis.md).

---

## 2. Turning a review into decisions, one finding at a time

**Phase:** Design. Resolving the review's findings into the final design.

> We will now generate a new system-design-final-draft.md document by walking through your system-design-proposal-analysis.md document and addressing the issues and findings one by one. Once again, act as a Software Architect and guide me through resolving each issue and finding.

**What it was meant to achieve:**

- **Keep decisions with me.** The review's recommendations weren't applied wholesale. Each finding was presented with its options and trade-offs, and I made the call. I followed the AI's recommendation where it held up and overrode it where I disagreed: for example, I chose WebSocket over the recommended Server-Sent Events.
- **Leave a trail.** Every finding maps to a recorded decision and its reasoning, so the final design can be defended point by point in review.

**Outcome:** [`system-design-final-draft.md`](system-design-final-draft.md), with a decision log covering every finding. Working through the findings one at a time also surfaced problems the first review had missed. These are recorded in the README's AI corrections log.

---

## 3. Rejecting the offered options for a better one

**Phase:** Design. Deciding what happens when the replayed dataset runs out. The options offered were stop, loop automatically, or generate synthetic calls.

> Stop and restart to run, include a "RELOAD DATA SET" button at the top right corner of the page. Explain this design decision in the appropriate area of the README telling readers that it was added to ensure that demonstrations of the app functionality could proceed smoothly at any time once the app is running

**What it was meant to achieve:**

- **Design for how the app will actually be used.** The app will be demoed live in a review session, possibly long after it was started. None of the offered options handled that well: stopping leaves a frozen dashboard, looping makes charts jump backwards mid-demo, and synthetic data dilutes the real patterns.
- **Keep the data honest and the presenter in control.** A reload button keeps every number on screen real while letting the presenter restart the replay at any time.

**Outcome:** A single write endpoint (`POST /api/v1/replay/reload`) and a `replayEpoch` on every response and message. This added a requirement the original options didn't raise: keeping every open dashboard consistent after a reload.

---

## 4. Keeping the history of a changed decision

**Phase:** Design. The review showed that the original 200 ms latency target rested on a misreading of a perception study.

> Option 1, but keep a design note about the 200ms threshold

**What it was meant to achieve:**

- **Change my mind on the evidence, without erasing the reasoning.** I adopted the measurable 1-second freshness target, but kept a note on why 200 ms was proposed and why it was replaced.
- **Make the change easy to discuss.** A reviewer can see how the thinking moved, which is more useful in a review than a silently corrected number.

**Outcome:** Section 5.2 of the final design. The observed latency will be reported against both thresholds.

---

## 5. Tying a metric definition to the decision it supports

**Phase:** Design. Choosing the denominator for booking rate, given that recent outcomes arrive late.

> Option 1, explain in the README that this is done to provide the most accurate possible decision for financial purposes.

**What it was meant to achieve:**

- **Pick the metric for the decision it drives.** A marketing manager uses booking rate to move budget, so the definition should count every call a source paid for, including the ones nobody answered, while staying as close to true as possible in the presence of late data.
- **Write the reason down for reviewers.** The README records why this denominator was chosen, not just what it is.

**Outcome:** Booking rate is booked ÷ calls with a known outcome, with pending calls shown as their own column. Over the last 3 days it reads 1.4 points low, against 3.0 points for the simplest alternative.
