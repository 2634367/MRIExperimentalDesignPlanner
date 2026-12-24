# Designing an experiment

This guide explains how to think about a design in this app, where each setting lives, and how the randomness works. [TUTORIAL.md](TUTORIAL.md) is the click-by-click reference for every screen; this guide is the map and the reasoning behind it.

Words in **bold** are the app's own labels.

## The model in one picture

```
Prompt lists        what varies from trial to trial (words, pictures, sounds, answers, categories)
   |
Trial types         one kind of trial: phases, timing, what is on screen, which list it draws from
   |
Runs                one scan: lead-in, blocks of trial types, rests, lead-out
   |
Sessions            one visit: runs, other scans and breaks, in order
   |
Order               every visit a participant makes, in the order they come
   |
Days                when each participant comes, on a calendar
   |
Seed                draws every trial of every visit, per participant
   |
Run plans           concrete trial lists, played by the browser or PsychoPy
```

The design screens nest the same way a participant meets them: each **visit** plays one **session**, a session plays steps (runs, other scans, breaks, and step groups), a **run** plays **blocks**, and a block plays **trial types**. The **Outline** screen shows that whole tree, as designed or as one participant's visits, and every name in it opens its own screen.

Sessions, runs, trial types and prompt lists can each be filed in folders ("Aim 1", "Held-out set 1") instead of grouping them with name prefixes. Folders only change how the screens look; they never change what plays or what the results are called. **Folders from name prefixes** turns existing prefixes such as "Q · " or "Aim 1 : " into folders in one step.

Three ideas run through everything:

- **A trial type is a condition.** Anything that differs in cue, task or timing is its own trial type. Anything that differs only in content (which word, which answer) is a column in a prompt list.
- **You set the counts; the app reports what they cost.** It does not solve for a design. Overview tells you the hours, Runs tells you the efficiency, and **Things to fix** tells you what is wrong.
- **Randomness happens once, in the browser, from a seed.** The compiler (`static/js/compile.js`) turns the design and a seed into concrete run plans. The players never randomize anything, so what you preview is what the scanner plays.

## Where everything is

| You want to... | Screen | Section |
|---|---|---|
| Name the study, set who it belongs to | Overview | Experiment |
| See hours, participants, weeks needed | Overview | Scanner hours, Calendar |
| Set limits on run or session length | Overview | Limits |
| See everything that is wrong | Overview | Things to fix |
| Enter stimuli, answers, categories | Prompts | Columns, Items, Import CSV / paste |
| Upload pictures and sounds | Pictures & sounds | |
| Set TR, dummy volumes, trigger key, t0 | Scanner & display | Scanner |
| Set quit and continue keys | Scanner & display | Keys |
| Set the one fixation mark | Scanner & display | Fixation mark |
| Set design-wide jitter | Scanner & display | Jitter |
| Set the locked seed, per-participant orders | Scanner & display | Randomization |
| Find duplicated screens and link them | Scanner & display | What's on screen |
| Build a trial: phases, durations, layers, keys | Trial types | Phases, On screen |
| Choose a trial type's list, order, repeats, balance | Trial types | Prompts |
| Draw only some categories or one set | Trial types | Prompts › **Only items where**, **And where…** |
| Mark the phases you will analyse | Trial types | each phase: **Model this phase in the HRF analysis** |
| See overlap between trials | Trial types | Predicted response |
| Build a run: blocks, mix, rests, lead-in/out | Runs | Blocks |
| Shuffle or rotate blocks | Runs | **Block order**, **Keep in place** |
| Check a run's statistical efficiency | Runs | Design efficiency |
| Build a visit: runs, scans, breaks | Sessions | Steps |
| Shuffle or rotate runs within a visit | Sessions | **Run order**, the pin on a run step |
| Preview the trials a seed draws | Runs, Sessions | Generated order |
| Put visits in a specific sequence | Order | |
| Book participants on dates | Days | Book a visit, Auto-fill |
| Set the response shape for every graph | HRF model | |
| Compare trial types side by side | Figure builder | |
| Lock the order, download the full list | Report | Locked order |
| Write the methods, download tables and figures | Report | Methods, Tables, Figures |
| Send plans to the scanner machine | Report | Publish |
| Check how runs went | Results | |
| Edit sequence parameters for the team | Scanner cards | |

## Designing a study, step by step

The order below is one that works. Each step says what to decide, then where to set it.

### 1. Name your conditions

Write down every kind of trial: each task, each control, each held-out set that needs its own rules. Each one becomes a trial type. If two conditions differ only in content, such as true versus false answers, keep them as one trial type and put the difference in a prompt list column.

### 2. Build the prompt lists

One list per pool of stimuli. Give it a column for everything that varies or that you will balance or filter on: the text, a picture, a sound, the answer, a category, which set an item belongs to. Trial types then take the part of the list they need with filter rows. See [Categories, sets and filter rows](#categories-sets-and-filter-rows).

### 3. Build the trial types

For each condition:

1. **Phases**: one per screen (fixation, cue, stimulus, response window). Set each duration as fixed or jittered.
2. **On screen**: the layers each phase shows. Use `{column}` to show a list's values.
3. **Record keys** and **Expected key** where there is a response, so it can be scored.
4. Tick **Model this phase in the HRF analysis** on the phases you will analyse. These become the regressors.
5. Under **Prompts**, choose the list and how items are drawn (see [How items are drawn](#how-items-are-drawn)).
6. Read **Predicted response**: if **Under next peak** is high, the phases are too close together for the HRF to separate them. Lengthen the gaps or add jitter.

### 4. Set the design-wide pieces

On **Scanner & display**: TR, dummy volumes, trigger key, and **Run clock starts at**. Ask your site whether pulses arrive during dummy volumes; this setting decides t0, and every onset hangs on it. Then the fixation mark and the design-wide jitter.

### 5. Build the runs

A run is one scan. Add blocks, and in each block the trial types and **How many**. Decide:

- **Trial order** within a block: **Shuffled**, **As listed**, or **Alternating** (A B A B, then whatever is left).
- **Repeat** for the block.
- **Block order** across the run, and whether any block is **Keep in place** (an opening rest, for example).
- **Rest after the block**.

Then read **Length and timeline** (does it fit your scanner booking?) and **Design efficiency** (can the modelled phases be told apart?). A largest VIF above 5 or a largest |r| above 0.8 is a problem: add jitter, change the mix, or change the order.

### 6. Build the sessions

A session is one visit. Add the runs, other scans (structurals, field maps) and breaks in order. Set **Visits per participant** to how many times each participant does this session, and **Run order** if runs should move between visits.

Steps that many sessions share, such as the scanner setup, belong in a **step group**: define it once under **Step groups** and add it to each session as one step. A session plays the group's steps right where the group sits, exactly as if they were written there, and a change to the group reaches every session that uses it. **Make step group…** turns steps already in a session into a group and offers to use it in every other session that has the same steps.

### 7. Put the visits in order (optional)

If every participant does the same sessions in a fixed pattern that the counts alone cannot express ("a localizer every 5th visit"), use **Order**. Press **Build from counts**, then drag visits into place. While Order has visits, it decides the counts and the study draw follows it.

### 8. Check the budget

On **Overview**, set **Hours available** and **Participants**. The hours table shows what your counts cost. Clear **Things to fix**.

### 9. Book it

On **Days**, add participants and press **Auto-fill**, or book visits by hand. A participant's bookings decide their visit sequence, so each participant's draw follows their own calendar.

### 10. Look at the draw, lock it, publish

Open the **Generated order** card on a run or session and read what will actually play. When you are happy, press **Lock this seed** (or **Shuffle** in Report › Locked order). Then **Publish** in Report. See [From design to scanner](#from-design-to-scanner).

## Categories, sets and filter rows

### Describe each item with columns

Keep every stimulus of one kind in one list, and describe each item with columns rather than splitting it into many lists. One column per question you will ask of an item:

| Column | Says | Used for |
|---|---|---|
| `category` | what kind of item it is | which trial type draws it, or **Balance by** for variety |
| `answer` | the right answer, if there is one | **Balance by**, and **Expected key** › **From column** for scoring |
| `set` | which pool it belongs to (`dev`, `held-out 1`, `held-out 2`) | keeping training and test items apart |

For example, a question list of 270 items:

| category | items | answer | set |
|---|---|---|---|
| General Knowledge, Arithmetic, Rhyme Judgment, Category | 40 each | yes / no, half each | 28 dev, 6 held-out 1, 6 held-out 2 |
| Biographical, Emotional | 40 each | blank (no right answer) | 28 dev, 6 held-out 1, 6 held-out 2 |
| Ambiguous Category | 30 | ambiguous | all dev |

Import it with **Import CSV / paste** on Prompts: the first row names the columns. Renaming a column's key later updates every filter, balance and layer that uses it.

### Filter rows

On a trial type, under **Prompts**:

1. **Only items where** picks a column, then the chips pick its values. An item passes if its value is **any** of the picked chips.
2. **And where…** adds a row on another column. An item is drawn only if it passes **every** row.
3. A row with no chips picked lets every item through. **(remove this condition)** in a row's select drops it.

Each chip shows how many items have that value among those the other rows let through, and the line under the rows says how many the trial type draws: "Draws 28 of the list's 270 items." A **(blank)** chip matches items with that column empty.

Two rows are usually enough: one for what kind of item, one for which pool.

| Trial type | Only items where | And where | Draws |
|---|---|---|---|
| Q · Arithmetic | category is Arithmetic | set is dev | 28 |
| Held-out test set 1 · Arithmetic | category is Arithmetic | set is held-out 1 | 6 |
| Control · No answer | category is General Knowledge, Arithmetic, Rhyme Judgment, Category | set is dev | 112 |
| A new trial type for the ambiguous items | category is Ambiguous Category | set is dev | 30 |

**Things to fix** reports an error when a row names a column the list no longer has, and a warning when the rows together let no item through.

### One trial type per category, or one for several?

- **One per category** when the category is a condition you will analyse: each trial type's modelled phases are their own regressors, so Arithmetic and Rhyme Judgment can be compared.
- **One for several** when categories are only variety, as in a control. Pick several chips in the category row and set **Balance by** to `category`, so each category comes up equally often.

### How filters work with Repeats and Balance by

- **Items used are tracked per list, not per trial type.** Two trial types whose rows overlap share that memory, so a dev question shown by a question trial type is not shown again by a control in the same run or visit (under their Repeats). Rows that do not overlap, such as `set is dev` against `set is held-out 1`, never compete for items, which is what keeps test items out of training.
- **Balance by counts among the filtered items.** Balancing a General Knowledge dev trial type by `answer` alternates its 14 yes and 14 no items.
- **Blank values count as a value.** Biographical and Emotional items have no answer, so leave **Balance by** empty for them, or balance by `category`. A trial type that mixes them with yes/no categories and balances by `answer` splits three ways: yes, no and blank.
- **A column with one value has nothing to balance.** Every Ambiguous Category item has the answer `ambiguous`, so balance it by something else or not at all. For scoring, set **Expected key** › **From column: answer** and leave `ambiguous` on **not scored**, or give it its own key.

### Adding a category later

A new category is drawn by nobody until a trial type picks its chip, because filter rows list values explicitly. Adding rows to a list therefore never changes what an existing trial type draws, unless the new rows carry a value that trial type has already ticked. To use a new category:

1. Add its items to the list with the `category`, `answer` and `set` values filled in.
2. Make a trial type (or duplicate a similar one) and set its rows, for example category is the new one and set is dev.
3. Decide **Repeats**, **Balance by** and **Expected key** for it.
4. Put it in a run's blocks, then read the run's **Generated order** to see its items come out.

If some of the new items should be held out for testing, give them `held-out 1` or `held-out 2` in the `set` column before any participant is run, so the held-out trial types can draw them.

## How randomness works

### One seed draws the whole study

Every random choice (item picks, trial order, block order, run order, jittered durations, lead-ins) comes from one number: the seed. The seed does not draw one session on its own. It draws a participant's **whole study**, visit by visit, in order: visit 1, visit 2, up to the last. That is what lets rules like "every item once before any repeats" hold across all of a participant's visits.

- **The same seed always gives the same study.** Copy a seed to a colleague and they see exactly what you see.
- **Each visit is different.** A session done 23 times gives 23 different visits, each drawn in turn.
- **Each participant is different**, when **Different order per participant** is on (Scanner & display › Randomization; on by default). A participant's order then comes from the seed and their label together. Turn it off and every participant gets the same study.

Internally the draw uses separate streams for items, for order and for timing. That has two practical effects:

- Editing a jitter window changes durations but does not change which items are shown.
- Editing visit 3 does not shift the order of visit 40.

### Every random choice and where it is set

| What is random | Where | Choices |
|---|---|---|
| Which item a trial shows | Trial types › Prompts › **Order** | **Shuffled** or **In list order** |
| How often an item may come back | Trial types › Prompts › **Repeats** | **Not within a run**, **Not within a session**, **Not until all are shown (whole study)**, **Allowed** |
| Keeping a column even | Trial types › Prompts › **Balance by**, **Share (%)** | any column of the list |
| Trial order inside a block | Runs › block › **Trial order** | **Shuffled**, **As listed**, **Alternating** |
| Block order inside a run | Runs › **Block order** | **As listed**, **Shuffled each visit**, **Rotated across visits**; **Keep in place** per block |
| Run order inside a visit | Sessions › **Run order** | **As listed**, **Shuffled each visit**, **Rotated across visits**; pin per run step |
| Jittered durations | Trial types › phase › **Duration**; Scanner & display › **Jitter** | fixed, geometric, uniform, exponential |
| Order differs by participant | Scanner & display › Randomization | **Different order per participant** |
| The seed itself | Scanner & display › Randomization; any Generated order card; Report › Locked order | dice, type a number, lock |

The order of visits is not random: it comes from the participant's bookings on **Days**, then the **Order** screen, then each session's count in Sessions order.

### How items are drawn

**Order**

- **Shuffled** picks items at random, under the Repeats and Balance rules.
- **In list order** walks down the list and wraps round. With **Not within a session** it starts from the top at each visit; with **Not until all are shown (whole study)** it carries on where the last visit stopped.

**Repeats** decides how long an item stays used:

| Repeats | Within a visit | Across visits | Counts per item |
|---|---|---|---|
| **Not within a run** | no repeat inside one run | prefers the least-shown items | close to even |
| **Not within a session** | no repeat inside one visit | prefers the least-shown items | close to even |
| **Not until all are shown (whole study)** | no repeat | every item once, then every item again (a new cycle) | exactly even, give or take the last partial cycle |
| **Allowed** | anything | anything | uneven: each trial is an independent draw |

Use **whole study** for a held-out test set, where every item must be seen an equal number of times across the study. Use **Allowed** when you want independent random draws and do not mind uneven counts. The **Randomization** card on Scanner & display lists every whole-study trial type with its numbers, for example "Held-out set 1: 6 items, shown 90 times, 15 cycles".

If a list runs out inside a visit, items repeat rather than the run failing; **Things to fix** warns ahead of time and the Generated order card names the list. Under whole study, cycling is expected and is not a warning.

**Balance by** keeps one column even. Each pick first chooses which value of that column comes next, taking whichever has been used least so far (ties at random), then picks a random item with that value. So ten picks balanced by answer give five yes and five no, not whatever luck gives.

- **Share (%)** appears when the column has exactly two values, and sets how often the first one comes up. 50 is even; 70 gives about 70%, held within one trial of that share. The order stays random within that limit.
- An empty value counts as a value of its own. A list where some items have no answer, balanced by answer, splits three ways: yes, no and blank.
- With **whole study**, the balance runs across all visits. Otherwise the tally restarts each visit.
- Balance by applies to **Shuffled** only.

### Shuffled versus rotated

For blocks in a run and runs in a visit:

- **Shuffled each visit**: a fresh random order every time.
- **Rotated across visits**: the order turns by one each time it is played in the study. With runs A, B, C: A B C, then B C A, then C A B. With two runs, it alternates A B / B A. Use it when you want counterbalancing you can predict.
- **Keep in place** (blocks) and the pin (run steps) hold an item at its position while the others move. Scans and breaks in a session never move.

### Seeing the draw

Every run and session editor ends with a **Generated order** card. It shows every trial the seed draws, with its block, trial type, item, onset and phase durations, exactly as it will play.

- **Seed**: type one, or press the dice (**Try another seed**) for a random one. Trying seeds changes nothing saved.
- The copy button (**Copy this seed**) copies the seed.
- **Lock this seed** saves it in the design. **Back to locked seed** returns to it.
- **Participant**: whose study to show.
- **Played as**: which visit to show. For a run, **On its own (Play on this screen)** is the run played alone, which is drawn separately from the same run inside a visit.

**Report › Locked order** shows the same thing for the locked seed: pick a participant, then a visit or a run. **Download full list** is a CSV of every trial of that participant's study, with participant, visit, item id and onsets in seconds from t0. That CSV is the easiest way to check counts, balance and spacing in a spreadsheet.

### Sharing a draw

A seed plus a participant label reproduces every trial exactly. To share an order, copy the seed and say which participant. With **Different order per participant** off, the seed alone is enough.

### What can differ from the locked draw

- **Editing the design.** The seed stays, but the parts you changed come out differently. Report says when the design has changed since the last publish.
- **The run dialog.** When you type a participant, it prefers items they have not been shown yet, from their run records (trial types on **Allowed** or **In list order** ignore this). **New random seed** in the dialog tries another order for that play only.
- **Published plans** follow the draw and ignore run records, because the draw already spreads items over visits.

## Recipes

**A held-out test set, every item equally often.** Mark the held-out items in a `set` column and give the trial type a row **And where** set is that value. Give the trial type **Repeats: Not until all are shown (whole study)**. Check the cycle count on Scanner & display › Randomization, and the per-item counts in the Locked order CSV.

**Independent random draws.** **Repeats: Allowed**. Counts will vary from item to item, as they would by chance.

**Balanced true/false answers.** Add an answer column, set **Balance by** to it and **Share (%)** to 50. For a 70/30 split, set 70.

**Opposite-answer control.** Use the same list in a second trial type and, under **Expected key** › **From column**, map the answers the other way round.

**Counterbalance two runs across visits.** Put both runs in the session and set **Run order** to **Rotated across visits**. Visits alternate A B / B A.

**A rest block that always comes first.** On the run, set **Block order** to **Shuffled each visit** and tick **Keep in place** on the rest block.

**A localizer every fifth visit.** Make the localizer visit its own session, then lay out the visits on the **Order** screen.

**Everyone gets the same order.** Turn off **Different order per participant**.

**Compare two timing choices.** Make one trial type per choice and put them side by side in **Figure builder**, then compare **Design efficiency** for runs built from each.

## From design to scanner

1. **Lock the order.** Report › Locked order › **Shuffle**, or **Lock this seed** on any Generated order card.
2. **Publish.** Report › **Publish** compiles every visit of every participant on Days, labelled `sub-<label>_ses-<visit>_run-<n>`, plus each run alone as `run-<n>`. With no participants, visits are `ses-<visit>_run-<n>`.
3. **Fetch and run** on the stimulus machine, picking one visit:

   ```bash
   PYTHONPATH=runner python3 -m fmri_runner --planner https://designer.example --experiment EXPERIMENT_ID --key-file key.txt --only sub-P01_ses-03 --participant P01
   ```

   `--list` shows every label. If the network fails, the last fetched copy runs.
4. **Bring results back.** Runs launched from the app record themselves; for a bundle, use **Add run results**. Check each run's verdict on **Results**.

Publish again after any change to the design; published plans show what was published, not what is on screen now. Before a real participant, go through [the checklist in the tutorial](TUTORIAL.md#before-a-real-participant).

## Common questions

**Is "Not within a session" enough for a held-out set?** It stops repeats inside a visit and prefers the least-shown items across visits, so counts come out close to even. If the counts must be exactly even, use **Not until all are shown (whole study)**.

**Why does the same run look different under "Played as"?** A run inside a visit is drawn as part of that visit, after everything before it in the study. A run played alone is drawn on its own. Both are listed because both can be played.

**Do I need to lock a seed?** Without one, each play makes its own order. Lock one before publishing so the scanner, the CSV and the report all agree.

**Will changing the seed change what has already been run?** No. Runs already played keep their own order in their records.

**Where is the randomness code?** `static/js/compile.js`: `Compile.study` draws a study, `Compile.mix` derives the separate streams, and the item picker handles Repeats and Balance by. `static/js/seedbar.js` is the Generated order card.
