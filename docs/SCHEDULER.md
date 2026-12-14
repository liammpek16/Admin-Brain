# Daily scheduler (local, free)

A Windows Task Scheduler job runs the morning routine so trend history accumulates and a
fresh brief is waiting each day. **Local only — no cloud agent, no API, $0.**

- **Task name:** `AdminBrain-DailyBrief`
- **When:** daily at **07:00** (runs when next available if the machine was off).
- **What it runs:** `node tools/daily.js` → `metrics` (writes `Metrics/<date>.md`) then
  `inbox` (writes `Daily/<date>.md` morning brief).

## Daily briefing (desktop scheduled task)

The daily briefing is **not** part of the 07:00 job: it runs at **07:45** as the Claude desktop
scheduled task **Daily briefing** (`daily-briefing`), after the *Job hunt email sync* (07:30–07:34)
has updated the Job Hunt board from Gmail. That run builds `Briefings/<date>.md` (job hunt + news +
AI), fills in the SE talking points, checks today's calendar read-only, and re-runs `inbox` so the
Daily note links the briefing. The first ▶ LISTEN of the day in the HUD makes the spoken audio (about
a minute). To have it ready at 07:45 instead, add `npm run briefing:audio` to that task after the
talking points. Desktop tasks run while the Claude app is open; a run missed while the
app was closed runs on next launch. Manage it in the app's scheduled tasks list (pause, Run now,
edit). Without Claude, `npm run briefing` still builds everything except the talking points.

## Manage it (PowerShell)

```powershell
# See status / last result (0 = success)
Get-ScheduledTaskInfo -TaskName "AdminBrain-DailyBrief"

# Run it now
Start-ScheduledTask -TaskName "AdminBrain-DailyBrief"

# Change the time to 08:30
Set-ScheduledTask -TaskName "AdminBrain-DailyBrief" -Trigger (New-ScheduledTaskTrigger -Daily -At 8:30am)

# Disable / re-enable
Disable-ScheduledTask -TaskName "AdminBrain-DailyBrief"
Enable-ScheduledTask  -TaskName "AdminBrain-DailyBrief"

# Remove entirely
Unregister-ScheduledTask -TaskName "AdminBrain-DailyBrief" -Confirm:$false
```

Re-create it by running the `Register-ScheduledTask` command from the project setup, or
just run `node tools/daily.js` manually any time.
