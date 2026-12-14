' Runs tools/run-content.cmd without a console window (Windows Task Scheduler, daily 09:00).
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
WScript.Quit sh.Run("cmd /c """ & dir & "\run-content.cmd""", 0, True)
