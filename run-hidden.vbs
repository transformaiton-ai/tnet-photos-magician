Option Explicit
' Start TNet Photos Magician with NO console window (fallback launcher;
' the Desktop shortcut created by install.bat does the same thing).
Dim shell, fso, here, electron
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
electron = here & "\node_modules\electron\dist\electron.exe"
If Not fso.FileExists(electron) Then
  MsgBox "Photos Magician is not installed yet." & vbCrLf & _
         "Double-click install.bat first.", vbExclamation, "Photos Magician"
  WScript.Quit 1
End If
shell.CurrentDirectory = here
shell.Run """" & electron & """ """ & here & """", 0, False
