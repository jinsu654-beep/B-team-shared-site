' Opens the program window (tools/run-app.cmd) without a console window. Used by the desktop shortcut.
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
sh.Run "cmd /c """ & dir & "\run-app.cmd""", 0, False
