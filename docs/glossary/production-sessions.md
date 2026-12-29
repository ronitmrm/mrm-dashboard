# Production Sessions

## Production unit scope

Shared production features and fixes apply to Conventional-01, Conventional-02,
CNC-01 and Forging, including when a request is explained using a CNC example.
A feature is unit-specific only when that restriction is explicitly requested
and recorded in its lifecycle definition. Each unit retains its own records,
masters, machines, permissions and configured production calendar.

Production pages use the same layout and workflow across all four units, with
CNC as the reference. Planning Control contains the shared RM status, session
flag and workflow exception review; it has no unit-specific tool/fixture panel.
All production rules use this same CNC reference, except each unit keeps its
measurement methods and working hours. Masters and operational records remain
scoped to their unit. Quality session closing and corrections follow the same
rules in every unit, subject to that unit's recording permission.

## Work order job cards

Each Job Card identifies one production order line. Multiple Job Cards may share
the same FG PO and Part Code, with separate ordered quantities, routes, material
readiness and production history. Reimporting a Job Card updates that line; it
must not reassign the Job Card to a different FG PO or part. Duplicate Job Cards
within one import are rejected.

## Lifecycle

Quality Inspection Parameter masters remain scoped to their production unit,
part, route option, and setup. Parameter Master and Measuring Instrument Master
are Universal: one shared vocabulary across all units. Inspection forms select
an active parameter name and, when supplied, an active measuring instrument.
Existing names seed these lists without changing inspection identities or results.
Names are unique ignoring case and surrounding spaces. Referenced names cannot
be deleted; inactive choices remain in history but cannot be selected for new saves.

Quality Inspection Parameter rows may be revised after use, including their name,
specification, instrument, tolerances, input type, sequence and remarks. New FPIR
and hourly checks use the current active master. Saved inspections retain a
snapshot of every parameter's definition and their recorded readings/results;
master edits never rewrite that evidence. Reopening a saved hourly check uses
its saved definitions, including parameters subsequently removed from the master.
Saving an hourly check completes it with an overall OK or Not OK result. Saved
hourly checks use the signed-in performer's active Employee ID and name when
linked, or the signed-in account name otherwise, as Checked By.
FPIR and completed hourly checks may have their readings and remarks corrected
only with a required reason. Each correction preserves the original inspection
identity, checker and time, and records the editor, reason, time, and before/after
evidence. Inspection parameter definitions remain the snapshots captured when
the check was first saved. The Hourly Check Register lists this same saved
evidence for later review; it is not a separate copy of the inspection.

Each new Setting completion creates a separate first-piece inspection task,
including when a Planner reopens an unfinished setup. Its report is identified
by the job, part, option, setup, machine and Setting task assignment time.
Retrying that same task keeps the same report identity. A new task's readings
must not overwrite an earlier approval or require an old-report correction
reason. Earlier reports remain available for review and reasoned correction.
New task reports must still belong to that Setting request at the inspection
time; a released, replaced, completed or already approved task cannot be submitted
again as a new report.

Setup Checklist masters belong to one production unit. New checklist codes use
one shared SC sequence across all units and are assigned when saved. A code cannot
belong to another unit; tasks may only select and complete their unit's templates.
Editing a unit's checklist does not change another unit's checklist. Existing
checklist and completion records retain their identities when assigned to a unit.

Each individual machine has one assigned setup checklist from its production
unit. Several machines may share a checklist. Authorized checklist-master staff
manage these assignments; operators receive the assigned checklist automatically.
New setup work cannot complete Setting without an active machine assignment.
Machines such as Blasting Machines that skip Setting retain that lifecycle.

A setup keeps its checklist when the machine's assignment changes. New assignments
apply to the next setup. Saved and partly completed checklists retain their item
definitions and answers. A checklist already used by setup work cannot be edited
in place; create a new checklist and assign it for future setups. Existing machines
initially retain the checklist previously selected for their production unit.

Incomplete checklist answers may be saved as progress, but cannot be marked
Completed. Completion requires every active required point for the Setting phase
to have an explicit answer, validated against the unit's master on the server.
For points marked Required, either Yes or No satisfies a checkbox/Yes-No answer;
an untouched/blank selection blocks completion. Optional points may stay blank.
Numeric zero is a valid answer. Saving incomplete progress
clears the checklist completion timestamp and leaves Setting Done locked.
Setting Done rechecks saved answers on the server in every production unit, so a cached checklist
or an earlier Completed status cannot bypass this lock.

An actual shop-floor setup remains visible and locked to its physical machine
after RM reaches the machine, even when its cycle or tooling master is still
incomplete. Missing masters continue to block unstarted setup planning. For CNC
startup openings, an `operator_started` setup is Running from the saved opening
state; its cycle time may be entered when that setup's real session starts.
The saved setup stage is available to the next Shop Floor, Machinist, or Quality
task immediately; a pending planning recalculation does not delay that handoff.

All four production units use RM at Machine → Setting → Quality Approval →
Machine Start, with no separate Pre Setting stage. Each unit's own checklist
points are completed during Setting, without requiring an earlier checklist
session. In Conventional-01 and Conventional-02 the Machinist records 20 Pcs
Produced after Quality Approval, and Quality approves those 20 pieces (without a
second first-piece report) before Machine Start. On that
approval the 20 pieces (or the whole order when smaller) are saved as good
production of the setup without a Worker, so the Worker must not weigh or count
them again; pieces that are not OK are not added. Quality can send the setup back for re-setting at either
approval; it then repeats from Setting. Required points previously labelled Pre Setting also require their own
Setting answers. Historical Pre Setting evidence remains recorded; it does not
complete Setting or block the next action. New Pre Setting events and checklist
start-phase submissions are rejected in every unit.

Blasting Machines use RM at Machine → Machine Start. They do not require
Setting, a setup checklist, or Quality Approval before starting. Machine Start
still assigns an active Worker and enforces material availability and machine
ownership. Other machine types retain the normal lifecycle above.

Blasting Cycle Master records a standard net batch weight in kg and total batch
time in minutes, including normal loading and unloading. The route still records
the actual weight of one piece in grams. Planning and production targets use the
batch rate; operators do not enter or calculate seconds per piece. Start and
session details show the kg/minute batch standard, with the session target in kg.
Recorded output continues to use the weighed kilograms and crate tare, while
piece quantities keep the Job Card and downstream WIP connected.

The task's permission in the selected Production Unit controls who may record
Shop Floor, Inprocess Quality, Machinist, and Planner work. RM at Machine,
Setting, Quality Approval, Machine Start, first-piece inspection, and
dispatch approval record the signed-in performer's active linked Employee ID and
name when available, or their signed-in account name otherwise. A user cannot
record these actions for another employee. Machine Start separately assigns an
active Worker as operator.
Any user with Production Sessions recording permission for the unit may start a
Production Session. The starter is filled from their active linked Employee ID
and name when available; an authorized account without an Employee link uses
its signed-in account name and is audited by user ID. They select the operator
from active Shop Floor Workers in that production unit.
The starter and assigned operator are recorded separately.
Session close, corrections, downtime, and rejection may be recorded by an account
with Production Sessions recording permission for that unit. They display the
active linked Employee ID and name when available, or the signed-in account name
otherwise. An eligible department assignment retains its department attribution;
an account without one is recorded as Authorized Staff. A user with one eligible
department has it selected automatically, while a user with multiple eligible
departments chooses the department for the action.
The separate machine Worker selection is an assignment and still requires a
Worker designation.

Planner decisions identify the operation by its setup number. Display labels
such as `P1` and `Setup 1` refer to setup `1`; they must not prevent a saved
machine movement, interruption or queue order from applying. This rule is shared
by every production unit. Shop Floor uses the resulting planner assignment.

A Production Session is one uninterrupted period in which one operator runs one machine for one Job Card, option, and setup. Operator, shift, item, job, option, or setup changes end the current session. Downtime belongs to the session and does not end it.

Scheduled production breaks are maintained per production unit in a break-time
master as daily IST start and end times. CNC-01 initially has 02:00–02:15,
10:30–10:45 and 16:30–16:45. A session retains the schedule in force when it
starts; later master edits affect new sessions, not existing sessions. Only the
portion overlapping a session is excluded from its
productive runtime and target quantity. A session outside a break loses no time;
06:00–13:00 loses 15 minutes for a 10:30–10:45 break. Breaks are planned
non-production time, not downtime events or machine faults. Where a recorded
downtime interval overlaps a break, that minute is excluded only once.

An authorized account starts and closes sessions and may record downtime or
rejection with Production Sessions recording permission for the unit. Department
attribution uses the signed-in user's active assignment when one applies.

Quality Control is the working queue for both pending first-piece inspections
and open downtime entered by Quality. A Quality-entered downtime stays in that
queue until Quality resolves it and resumes production. First-piece inspection
tasks and their saved reports are opened from Quality Control; saved reports
show their inspection readings and business identifiers, not internal database
or composite keys.

Close reasons are Shift Ends, Shift Change, Operator Change, Item Complete, Job / Setup Change, Manual Stop, and Awaiting material — release machine. Shift Ends is the default because it is the normal close path.

Choosing **Item Complete** closes the Production Session and marks that machine's
active setup Item Complete in the same transaction, which releases the machine.
Every setup requires usable RM of at least 95% of its requirement (the 5% shortage
allowance), or a Planner's explicit acceptance of a larger shortage on its Job Card,
before Item Complete can be saved, including corrections and other setup-completion
entry paths. See Job Cards → RM review and short receipt
acceptance. Manual Stop records output without completing the setup; the Planner's
Release machine action can then release only the selected assignment awaiting input.
**Awaiting material — release machine** saves the session's actual output and
releases that setup's machine together, using the normal session-recording permission
without a Planner action. The setup returns to Planned, inactive, and waits for more
RM (first setup) or upstream good output (later setups). Order targets, recorded
production and the RM shortage remain. Counter output or complete weight details
are required; Weight Pending cannot use this close reason. The first rework setup
cannot wait for fresh RM. The close reason is offered only when there is something
to wait for: on the first setup the Job Card's RM must be received less (usable RM
below 95% of Required RM, and the Planner has not accepted the short RM); on later setups the earlier setup must still be
unfinished. The Planner's Release machine action is not limited this way. An RM wait ends once usable RM reaches 95% of Required RM or the Planner accepts the short RM, so a setup released by mistake can restart. A closed-session correction may change Shift Ends or
another non-completion close reason to Awaiting material and release the matching
active setup in the same transaction. Actual output, a correction reason and the
current saved session version are required. A later session on that machine or a
changed assignment blocks the release. Item Complete must use Reopen Setup first.
Corrections may retain Awaiting material to correct output or timing. If Awaiting
material was chosen by mistake for a finished item, the correction may change it to
Item Complete, which completes the released setup; later sessions of that same setup
block this. No other change away from Awaiting material is allowed.
Shop Floor does not perform a second Item Finished or Setup Completion action.
The other close reasons end only the current session so the setup can continue in
a later session.
Shift Ends leaves a started setup at Machine Started. A later entry for an earlier
Shop Floor stage, such as a delayed Quality Approval, remains in the action
history but must not move the setup's current stage backward or reopen a
completed setup.
When a setup runs on parallel machines, each machine keeps its own Shop Floor
setup state. Starting or finishing work on one machine does not move or finish
the other machine's setup state.
Shop Floor Status reads the current saved setup state. A historical stage event
with a later effective time must not reopen a setup completed through a
closed-session correction. The session timeline shows the selected close reason.

A Counter session requires its end counter before it can close. A Weight session
may close after its work ends even when weighing is not yet practical. It then
has Weight Pending output: the machine and operator are released for the next
session, while produced, good and efficiency values remain provisional until an
authorized user records the weight.

An open session changes its displayed operational status to Closing Required as soon as its scheduled shift end passes. Closing Required sessions remain technically open, stay visible in the Session Register, can be isolated with the Status filter, and expose an immediate Close action so missed entries can be corrected using the normal close workflow. The system does not invent output or silently close them.

## Session corrections

Production Sessions cannot be deleted through the dashboard. Correct recorded
details in the existing session; use **Reopen Setup** when Item Complete itself
was mistaken. Previously reversed records remain excluded from active totals,
with their audit and deletion events retained as history.

**Correct start count** is available for open and closed Counter sessions under
the Production Unit's existing session-recording permission. It requires a
reason and the current saved session version. The new count must be a
non-negative whole number. For a closed session, end count minus corrected
start count must cover all recorded rejected pieces. Total and good pieces
are recalculated in both the session and its linked Production Entry;
efficiency and planning use that corrected output. Open sessions retain their
unsettled output until closed.

A changed start count is an explicit manual reading: its previous automatic
carry link is cleared, with the original link and count retained in audit
history. Other sessions' counters remain unchanged. End count, times, downtime,
rejections, Item Complete status and machine ownership remain unchanged.
The correction records the actor, reason, time and before/after values, and
queues planning refresh in the same transaction.

**Correct start date / time** is available for open and closed sessions under
the Production Unit's existing session-correction permission. A reason is
required. The correction updates the session and linked Production Entry's
start, shift and Production Date together. The original Session Reference stays
unchanged, even when its encoded date differs from the corrected Production Date.
Good and rejected pieces, counters, weights, end time, completion status and
machine ownership stay unchanged. Closed-session runtime, target and efficiency
are recalculated using the session's saved cycle standard and break schedule;
open-session timing uses the corrected start.

The corrected start cannot be in the future, follow the session's end, overlap
another machine session, change session order, or exclude recorded downtime.
The saved session version is checked again on save. The correction records the
actor, reason, time and original/corrected values in audit history and queues
planning refresh. Accident and Maintenance records are not rewritten.

A Planner may use **Reopen Setup** to correct a setup marked Item Complete in
error. A reason is required. The action reverses the current completion evidence,
clears the setup completion date, and returns that setup to **Planned**, inactive.
If the completion came from an Item Complete production-session close, that
session's close reason becomes Manual Stop; its times and quantities stay saved.
The action records the actor and before/after evidence. It never takes a machine
from another job. The Planner schedules the remaining work through the normal
planning actions, then production starts a new session. Open sessions and a
changed setup block the correction; refresh and review before retrying.

Reopen Setup excludes Job Cards after final dispatch, including historical
dispatch approvals without a quantity. Partial dispatch alone does not block
reopening: the Job Card remains open until the final setup is complete and all
recorded finished good has shipped. If a later setup in the same route is already
Item Complete, an earlier setup cannot reopen. Correct the later completion first.
These rules are checked again on save against current production records.

Historical output and recorded Machine Start evidence survive reopening or
releasing a setup. They do not make its current Planned state Running, reserve
its former machine, or create a missing-start workflow exception. Preparation
for a later run follows the current saved stage; historical output cannot
complete that run's Machine Start task.
Shop Floor Status, machine running indicators, task queues and Planner priority
previews all follow this current stage. Past quantities do not make a Planned
or preparing setup a currently running item.

A Change Priority preview keeps an already-running target setup on its current
machine with its actual production start. Only unstarted downstream setups wait
for the previous setup's forecast finish. Running setups continue against
available WIP; their finish forecast may extend to the upstream finish, but
their start and open Production Session are not reset by the priority review.

A closed Production Session may be corrected without reopening it. Authorized
users may correct its end time and method-specific output, add a missed bounded
downtime interval, or add a missed rejection entry. Every closed-session
correction requires a reason and records the actor, correction time, before and
after evidence. The original Session Reference and production context remain
unchanged.

Correcting the close reason to **Item Complete** also completes the matching
active setup and releases its machine atomically. A correction cannot release
that setup if a later session has started on the machine; finish the latest
session instead. Correcting a historical session never releases a different
setup now occupying the machine.

Session output carries its saved Job Card, part, route and setup identity into
planning. Good pieces count toward both Job Card totals and that setup's WIP,
including sessions entered retrospectively.

Correcting end time or adding downtime recalculates productive runtime and target.
For a closed session, an authorized correction may also edit a completed downtime
entry's reason or interval, or reverse an entry recorded in error. The correction
requires a remark and records the original and corrected downtime values in the
audit log. Edited intervals must remain within the corrected session and cannot
overlap another downtime entry. Reversals retain the original record as history
but exclude it from downtime totals. Downtime linked to an unresolved carry or
Maintenance breakdown is handled through its owning workflow.
Correcting Weight or Counter output recalculates total and good pieces. Adding a
rejection recalculates good pieces. Efficiency always follows the corrected total
pieces and target. A correction may not move the end before recorded downtime,
overlap the next session on the same machine, make rejection exceed produced
pieces, or break a counter already carried into a later session.

## Downtime lifecycle

**Bulk Breakdown** starts the same coded downtime on every currently running
Production Session in the selected Production Floor, after reviewing the affected
machines. Register filters do not narrow this action. Sessions already in downtime,
closed sessions, and previous-shift sessions awaiting closure are excluded.
The start defaults to now in IST and cannot precede an affected session's start.
The reviewed session set is checked again at save; if it changed, nothing is saved
until the user refreshes the preview. The batch is atomic and records a separate
audited downtime event per session. It does not close sessions, move setups, or
create Maintenance repair tasks. Each downtime follows the normal closure workflow.

Planner machine issues remain open until the planner marks the machine available.
An open issue whose To date has passed moves from Active Machine Issues to Pending
Review (India calendar date); a blank To uses the From date. The planner can mark
it available or extend its end date. Mark Available records the actor and time,
removes the issue from both queues, and retains it in Decision History. It ends
the availability restriction from today without reversing saved setup movements
or queue placements. This planner action does not close a production session's
downtime or start production.

Downtime starts with a coded reason and start time. A new downtime entry defaults its start time to the current IST time, while remaining editable for corrections. The server rejects downtime start, end, and resolution times in the future, including for linked Maintenance breakdowns. It remains open until an end time and one of two outcomes are entered: Resolved — Resume Production, or Shift Ended — Unresolved. Only one downtime interval may be open in a Production Session, and production cannot resume while it remains open.

An Accident is a downtime started on a running session with an existing downtime
reason and a required account of what happened. The report may identify multiple
lost Non Consumable Unit IDs and already used Consumables; both lists are optional
and may be empty when nothing was broken or lost. Optional remarks provide
additional context and remain visible in the saved report. Saving the accident
and its Unit ID losses is atomic: each lost Unit ID leaves company stock once and
keeps its Store history. Listed Consumables are evidence only; their earlier use
already reduced stock, so the accident does not post another debit. The accident
report stays linked to its downtime even after that interval closes or is
corrected. Accident downtime cannot be reversed through the ordinary downtime
correction because that would hide the report and would not restore any Store
losses.
If a lost Unit ID supplied active setup tooling, resolving the accident requires
usable replacement tooling allocated to that production unit. The unresolved
shift-end outcome remains available while replacement is pending.

An ordinary open downtime interval blocks End Session. A downtime linked to an
open Machine Breakdown is the exception: choosing Shift Ends closes that interval
at the entered session end as Shift Ended — Unresolved, while leaving the Machine
Breakdown open. Other close reasons still require the downtime to be resolved
first.

When a problem is unresolved at shift end, its current downtime interval closes at the scheduled shift end with Shift Ended — Unresolved, then the Production Session closes with Shift Ends. The problem appears as Carried Downtime for the next shift. Non-working hours are not counted. If the problem continues, the next shift starts a new downtime interval at that shift's start; resolving that interval clears the carry-forward. If the problem is fixed before the next shift, its actual resolution time clears the carry-forward without creating another production downtime interval.

An open Machine Breakdown blocks a new Production Session on that machine. When
the next operator waits until repair is complete, the breakdown continues without
a Production Session and therefore creates no additional session downtime. Its
completion time resolves the carried problem; the next operator then starts a
normal Production Session.

For example, Conventional downtime from 16:00 until the 20:00 shift end records 240 minutes. If still unresolved when the next General shift starts at 08:30 and repaired at 11:00, the next interval records 150 minutes; 20:00–08:30 is excluded.

## Shift and production date

| Production Floor | Shift   | Start | End   |
| ---------------- | ------- | ----- | ----- |
| Conventional-01  | General | 08:30 | 20:00 |
| Conventional-02  | General | 08:30 | 20:00 |
| Forging          | General | 08:30 | 20:00 |
| CNC              | A       | 06:00 | 14:00 |
| CNC              | B       | 14:00 | 22:00 |
| CNC              | C       | 22:00 | 06:00 |

Production Date is the date on which the shift starts. CNC Shift C therefore keeps its starting date after midnight until 06:00.

Friday is the default weekly off by Production Date. A Universal Planning Calendar
Working Friday entry opens that Production Date for its selected unit or Whole Factory.
Shift holidays reduce forecast capacity only for the named shift and scope;
existing entries close all factory shifts. See `job-cards.md` for overlaps and capacity.
Thursday's CNC Shift C continues
until Friday 06:00; the weekly off lasts until Saturday 06:00. For example,
8-Oct Shift C runs from 8-Oct 22:00 to 9-Oct 06:00, retaining 8-Oct as its
Production Date. CNC planning and planned-date task readiness use this same
06:00 boundary, including when a Planning Calendar holiday follows a working
day. Finish forecasts exclude closed Friday and holiday Production Dates; those
offs do not block planning, setup preparation, or setup starts.

Start Session pre-fills the selected shift's scheduled start. End Session pre-fills that session's scheduled shift end. Both remain editable for exceptions; for example, Conventional starts at 08:30 and ends at 20:00.
An actual session cannot end in the future or overlap another recorded session
on the same machine. Adjacent sessions and backdated gaps remain valid.
Historical quantity/downtime corrections that retain the same timing remain
available even when older records contain an overlap.

For CNC Shift C, End Session pre-fills 06:00 on the calendar day after the
session's Production Date, even when the session is closed late. Shift A and B
keep their end date on the session's Production Date.

## Session reference

Every session receives an immutable human-readable reference:

`<MACHINE>-<YYYYMMDD>-<DAILY_SEQUENCE>`

Example: `C501-20260815-03` is the third session for machine C501 on Production Date 15 August 2026. The daily sequence is scoped to machine and Production Date. The database UUID remains the permanent technical identity.

## Measurement and output

### CNC fresh-start transition

Only Job Cards with no production setup started enter the new CNC workflow.
Items already started finish entirely in the old system. Each machine finishes
its old-system queue before starting any new-system setup. Planning assumes idle
machines; planned dates remain estimates, and sessions record actual start/end
times when the machine switches. No historical opening quantities, setup states,
or invented production dates are imported. Every new Job Card follows the normal
material, route, setup, quality and production workflow from its first step.

Cycle Time Master revisions apply to the selected unit, item, route and setup.
Open production sessions adopt the revised cycle time, and planning refreshes
remaining-duration and completion estimates from the current master. The open
session's target is calculated using the revised cycle time for its available
production time through shift end.
Closed sessions keep their saved cycle standard and are never rewritten by a
Cycle Time Master revision. Their output and target change only through an
explicit audited closed-session correction. New sessions read the current master
on the server, even if the start form was opened earlier.
After accepted good production exists, planning subtracts that immutable output
from the setup quantity and forecasts only the balance at the revised cycle time,
effective no earlier than the revision date and the next working date after the
latest recorded production. It does not extrapolate the historical daily output
rate. The revised balance forecast also recalculates forecast WIP availability
and unlocked downstream setup dates; completed setups and actual WIP remain
unchanged.

Conventional-01, Conventional-02, and Forging use Weight. CNC selects Machine Counter or Weight per session. Weight entry records gross weighed kilograms including crates, the number of crates, and the selected per-crate tare of 1.1 kg or 0.9 kg; the system derives net produced weight and pieces. Counter continuity applies only when the immediately preceding closed session has the same machine, Job Card, Part Code, option, setup, and Machine Counter method.

Rejected pieces are included in total produced pieces. Good pieces equal total produced minus rejected pieces.

Open-session target quantity is displayed immediately for the entered session
start through its scheduled shift end, using the current cycle standard. A late
start excludes the earlier shift hours. Scheduled breaks and recorded downtime
reduce that available time; overlapping intervals count once. An open downtime
reduces the target as it continues, capped at shift end, including overnight CNC
Shift C. Elapsed productive runtime remains a separate actual measure.
The start form previews this target when the start time changes; the current
target is shown in the machine lookup, Session Register and session detail.

On closure, target quantity is the whole-piece capacity for actual productive
runtime: `floor((session duration - breaks/downtime without overlap) / cycle time)`.
A closed session keeps its saved cycle standard; its target changes only through
an audited timing or downtime correction that changes productive runtime.

Session efficiency compares total produced pieces, including rejected pieces,
with that target: `total produced / target quantity × 100`. It may exceed 100%
and is unavailable when the target quantity is zero.

Planning Control lists each closed, non-reversed Production Session whose
completed output gives efficiency strictly above 100%, across the full history
of the selected Production Unit. Sessions awaiting weight and sessions with no
positive target are excluded. These are informational flags: output, session
closure, setup progress and planning calculations continue without approval.

Planning Control displays these flags and raw-production workflow exceptions in
one Planning Review table. Each entry states **Session flag** or **Workflow
exception**. Resolving a workflow exception records the signed-in authorized
planner as the performer of the operator-started task.

The planner closes a flag by saving a non-blank comment describing the review
or action taken. The session then leaves the open flagged list, even if its
efficiency remains above 100%. The comment, planner and closure time remain in
the session timeline. Closure changes no production quantities or targets and
remains recorded through later session corrections.

Planner Actions never accept a second produced-quantity figure. When a planner decision stops or moves a running setup, its Production Session must first be closed through the normal Weight or Machine Counter workflow at the actual interruption time. The planner decision then reads the resulting canonical good output and uses it as interruption evidence; the same output therefore appears immediately in the Production Entry and Job Card.

Saving an approved machine move, parallel-machine target stop, priority stop, or machine-constraint move also releases each stopped setup's active machine ownership in the same transaction. Its workflow returns to Planned without marking the setup complete, the planner history retains the stop evidence, and the destination machine can immediately accept the approved setup.

The released Planned assignment remains in history without locking its former
machine. A stopped source stream with no remaining pieces preserves its recorded
production dates and output; it reserves no future machine time or idle-gap slot.
Shop Floor may prepare the setup on its newly planned machine after
recalculation. Once that setup becomes active there, its old inactive assignment
does not authorize another simultaneous start on the former machine; that still
requires a current Planner move or parallel-machine approval. A later release
supersedes earlier approvals for the released machine.

A Planner may add a compatible physical machine to a planned or running setup
even when the normal minimum-run rule would not split the quantity again.
Current setup machines keep their work. If the added machine owns another active
setup, the Planner can keep it running and queue the new work after it. This
preserves its active setup and open Production Session. Alternatively, the Planner
explicitly approves stopping that setup and closes its open Production Session
before saving. Only an approved stop releases that target setup and records its
settled output. The decision recalculates the shared remaining allocation and
downstream probable dates. The target queue position must be reviewed before saving.
The saved queue position remains binding during recalculation and idle-gap
filling. Unstarted jobs with earlier material dates cannot pass a setup placed
ahead of them by the Planner. Position 1 makes a ready setup available today,
subject to active-machine, WIP, tooling, and machine-unavailability constraints.
Shop Floor still completes the normal setup, quality approval, and machine-start
workflow on that machine before production begins.

A subsequent shop-floor transition supersedes that stop's workflow and preemption
effects. Historical stop evidence must not reset a resumed or completed setup.

Customer-order balance and physical WIP are separate. Customer balance is ordered
pieces minus final-setup good output, floored at zero. For a downstream setup,
physical WIP is the preceding route setup's pooled good output minus this setup's
total processed pieces (good plus rejected), floored at zero. A planner stop never
marks that stock complete. Replanning retains the normal customer-demand forecast
and also processes physical WIP exceeding it; it must not cap that stock at the
customer order. Already recorded good output is retained, never recreated.

Recalculation replaces allocations for the same Job Card/route/setup. New upstream
good output increases its existing remaining plan; it does not append a duplicate
batch. Sum remaining allocations across machines once. Production rejects consume
input stock and do not become downstream good stock. Pooled WIP quantity and
machine-capacity rules still control when stock can move. Explicit route-change
quantities retain their selected setup scope.

The interruption evidence also stores the immutable Production Session references and latest settlement time. This lets the Job Card trace every planner movement back to the exact weighed or counter-based production records.

When a machine problem delays work on the same machine, the Production Session remains open and an open Production Downtime Event is required before the delay decision can be saved. If the work moves to another machine, the source session must be closed first. Stopping running work on a destination machine follows the same close-first rule. Queued work that has not started needs neither output settlement nor session closure.

An active machine-unavailable window is a hard scheduling constraint. Automatic assignment and family idle-gap balancing must not place planned work on that machine when its production dates overlap the window. Shift All moves the machine's complete current planned queue, and subsequent recalculations may use the machine again only for work starting after the unavailable window.

## Operational and analytical views

Production Sessions belongs inside each Production Unit. Start Session offers a dropdown containing only currently running machines in that unit and fetches the selected machine's current planner assignment for verification before the authorized signed-in person chooses an active Worker as operator and enters the start time, measurement method, and applicable machine start count. It does not expose a daily all-machine board or queued machines.

The Production Session Register shows the full non-reversed session history for the selected Production Unit in one continuous table, newest first, without page controls. Search, status filters, and the register CSV download apply to that full history. Completing a setup retains its closed sessions. The Production Event Log presents that unit's lifecycle actions and child events chronologically for analysis without creating a second source of truth.

Shop Floor Status links each currently running item to its matching open Production Session and opens that session's detail directly. It does not duplicate session completion with a separate Item Finished action or repeat the worker name in the action cell.
