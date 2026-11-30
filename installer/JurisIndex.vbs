' Arranca o lançador do JurisIndex sem mostrar nenhuma janela.
' Uso: wscript JurisIndex.vbs [open|stop]
Option Explicit
Dim sh, fso, dir, arg
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
arg = "open"
If WScript.Arguments.Count > 0 Then arg = WScript.Arguments(0)
sh.CurrentDirectory = dir & "\app"
sh.Run """" & dir & "\JurisIndex.exe"" """ & dir & "\app\launcher.js"" " & arg, 0, False
