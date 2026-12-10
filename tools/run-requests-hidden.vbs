' Runs tools/run-requests.cmd without a console window (Windows Task Scheduler, every 2 minutes).
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
WScript.Quit sh.Run("cmd /c """ & dir & "\run-requests.cmd""", 0, True)
