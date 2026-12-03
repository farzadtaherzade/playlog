# Running the agent on Windows

1. Install Node.js 20+ (`node --version` should print something).
2. Copy this `agent/` folder somewhere permanent, e.g. `C:\playlog\`.
3. Copy `.env.example` to `.env` and fill in the four values.
4. Create `start-hidden.vbs` next to it:

```vbscript
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "C:\playlog"
sh.Run "cmd /c node agent.js >> agent.out.log 2>&1", 0, False
```

5. Task Scheduler -> Create Task -> Triggers -> New -> **At log on**.
   Actions -> New -> Program: `wscript.exe`, Arguments: `C:\playlog\start-hidden.vbs`.
   Settings -> uncheck "Stop the task if it runs longer than".
6. Sign out and back in, then check `C:\playlog\agent.out.log` for a `start` line.

The agent retries on its own. If the site shows "Stale since...", the agent is
not running - usually a suspended laptop or a Windows update that disabled the task.
