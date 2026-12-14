' Runs tools/run-invitations.cmd without a console window (Windows Task Scheduler, Mondays 08:00).
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
WScript.Quit sh.Run("cmd /c """ & dir & "\run-invitations.cmd""", 0, True)
