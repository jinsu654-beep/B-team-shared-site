' Runs tools/run-daily.cmd without a console window (Windows Task Scheduler, daily 15:00).
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
WScript.Quit sh.Run("cmd /c """ & dir & "\run-daily.cmd""", 0, True)
